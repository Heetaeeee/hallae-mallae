import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { createPatchQueue } from '../public/js/save-queue.js';

const source = readFileSync(
  new URL('../public/js/board.js', import.meta.url),
  'utf8'
).replace(/^import .*;\r?$/gm, '');

const tasks = [
  { id: 'p', title: '발표 준비', status: 'DOING', parentId: null },
  { id: 'c', title: '슬라이드 제작', status: 'TODO', parentId: 'p' },
  { id: 'api', title: 'API 연결', status: 'TODO', parentId: null },
  { id: 'done', title: '리허설', status: 'DONE', parentId: null }
].map((task) => ({
  ...task,
  dueDate: null,
  hours: null,
  assigneeId: null
}));

function browser(initialFolded = []) {
  const listeners = new Map();
  let stored = JSON.stringify(initialFolded);
  let requests = 0;

  function element(tag) {
    return {
      tagName: tag.toUpperCase(),
      children: [],
      dataset: {},
      events: new Map(),
      parentElement: null,
      connected: false,
      hidden: false,
      value: '',
      defaultValue: '',
      className: '',
      _text: '',

      get isConnected() {
        return this.connected ||
          Boolean(this.parentElement?.isConnected);
      },

      get textContent() {
        return this._text +
          this.children.map((child) => child.textContent).join('');
      },

      set textContent(value) {
        this._text = String(value);
        for (const child of this.children) {
          child.parentElement = null;
        }
        this.children = [];
      },

      append(...items) {
        for (const item of items) {
          if (item && typeof item === 'object') {
            item.parentElement = this;
            this.children.push(item);
          } else {
            this._text += String(item);
          }
        }
      },

      replaceChildren(...items) {
        this.textContent = '';
        this.append(...items);
      },

      addEventListener(type, callback) {
        this.events.set(type, callback);
      },

      querySelectorAll(selector) {
        const found = [];

        const match = (node) => {
          if (selector === 'article[data-task-title]') {
            return node.tagName === 'ARTICLE' &&
              'taskTitle' in node.dataset;
          }

          if (selector === 'details.group[data-status]') {
            return node.tagName === 'DETAILS' &&
              'status' in node.dataset;
          }

          if (selector === '[data-task-count]') {
            return 'taskCount' in node.dataset;
          }

          if (selector.startsWith('.')) {
            return node.className.split(/\s+/)
              .includes(selector.slice(1));
          }

          return node.tagName === selector.toUpperCase();
        };

        const walk = (node) => {
          for (const child of node.children) {
            if (match(child)) found.push(child);
            walk(child);
          }
        };

        walk(this);
        return found;
      },

      querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
      }
    };
  }

  const slot = element('section');
  slot.connected = true;
  slot.append(element('h2'));

  const input = element('input');
  const status = element('p');
  const nodes = new Map([
    ['#tasks', slot],
    ['#task-search', input],
    ['#task-search-status', status]
  ]);

  const context = vm.createContext({
    document: {
      activeElement: input,
      createElement: element,
      querySelector: (selector) => nodes.get(selector) ?? null,
      addEventListener(type, callback) {
        const callbacks = listeners.get(type) ?? [];
        callbacks.push(callback);
        listeners.set(type, callbacks);
      }
    },
    localStorage: {
      getItem: () => stored,
      setItem(key, value) {
        stored = value;
      }
    },
    createPatchQueue,
    savedRoom: () => null,
    roomsEnabled: async () => true,
    refresh: async () => {},
    api: async () => {
      requests += 1;
      return {};
    }
  });

  vm.runInContext(source, context);

  return {
    context,
    slot,
    input,
    status,
    saved: () => stored,
    requests: () => requests,

    search(query) {
      input.value = query;
      input.events.get('input')();
    },

    async data(next = tasks) {
      for (const callback of listeners.get('data') ?? []) {
        await callback({
          detail: { members: [], tasks: next }
        });
      }
    },

    cards() {
      return slot.querySelectorAll('article[data-task-title]');
    },

    visible() {
      return this.cards().filter((card) => !card.hidden);
    },

    columns() {
      return slot.querySelectorAll('details.group[data-status]');
    },

    enableProgress() {
      nodes.set('#progress', element('section'));
    }
  };
}

test('제목 검색은 앞뒤 공백·대소문자·한글 정규화 차이를 처리한다', async () => {
  const b = browser();
  await b.data();

  b.search('  aPi  ');

  assert.deepEqual(
    b.visible().map((card) => card.dataset.taskTitle),
    ['API 연결']
  );
  assert.equal(
    b.status.textContent,
    '검색 결과 1개 / 전체 4개'
  );

  b.search('발표'.normalize('NFD'));

  assert.deepEqual(
    b.visible().map((card) => card.dataset.taskTitle),
    ['발표 준비']
  );
});

test('일치하는 제목이 없으면 카드와 칸별 개수를 0으로 표시한다', async () => {
  const b = browser();
  await b.data();

  b.search('없는 제목');

  assert.equal(b.visible().length, 0);
  assert.match(
    b.status.textContent,
    /검색 결과 0개 \/ 전체 4개/
  );
  assert.match(b.status.textContent, /일치하는 작업이 없습니다/);

  for (const column of b.columns()) {
    assert.equal(
      column.querySelector('[data-task-count]').textContent,
      '0'
    );
  }
});

test('검색 중 결과 칸은 펼치고 검색을 지우면 기존 접기 설정으로 돌아간다', async () => {
  const b = browser(['DOING']);
  await b.data();

  const column = b.columns()
    .find((node) => node.dataset.status === 'DOING');

  assert.equal(column.open, false);

  b.search('발표');

  assert.equal(column.open, true);

  for (const node of b.columns()) {
    node.events.get('toggle')();
  }

  assert.equal(b.saved(), '["DOING"]');

  b.search('');

  assert.equal(column.open, false);
  assert.equal(b.visible().length, 4);
  assert.equal(b.status.textContent, '전체 작업 4개');
});

test('데이터를 갱신해도 검색어를 유지하고 새 카드에도 검색을 적용한다', async () => {
  const b = browser();
  await b.data();

  b.search('API');

  await b.data([
    ...tasks,
    { ...tasks[2], id: 'api2', title: 'API 테스트' }
  ]);

  assert.equal(b.input.value, 'API');
  assert.equal(b.context.document.activeElement, b.input);
  assert.equal(b.visible().length, 2);
  assert.equal(
    b.status.textContent,
    '검색 결과 2개 / 전체 5개'
  );
});

test('세부 작업을 검색해도 큰 작업 이름을 유지하며 서버 요청이나 데이터 변경은 없다', async () => {
  const b = browser();
  const before = JSON.stringify(tasks);

  await b.data();
  b.search('슬라이드');

  assert.equal(b.visible().length, 1);
  assert.match(
    b.visible()[0].querySelector('.badge--parent').textContent,
    /발표 준비/
  );
  assert.equal(JSON.stringify(tasks), before);
  assert.equal(b.requests(), 0);
});

test('검색 결과와 관계없이 진행 현황에는 전체 작업을 전달한다', async () => {
  const b = browser();
  b.enableProgress();

  vm.runInContext(
    'drawProgress = async (slot, members, tasks) => { globalThis.progressTaskCount = tasks.length; };',
    b.context
  );

  b.search('API');
  await b.data();

  assert.equal(b.visible().length, 1);
  assert.equal(b.context.progressTaskCount, 4);
});

test('검색 단어가 모두 들어간 제목을 순서·공백에 관계없이 찾는다', async () => {
  const b = browser();
  await b.data([
    ...tasks,
    { ...tasks[0], id: 'qna', title: '발표 질의응답 준비' },
    { ...tasks[0], id: 'partial', title: '발표 자료' }
  ]);

  for (const query of ['발표 준비', '준비 발표', '  발표 \t 준비  ']) {
    b.search(query);

    assert.deepEqual(
      b.visible().map((card) => card.dataset.taskTitle),
      ['발표 준비', '발표 질의응답 준비'],
      query
    );
    assert.equal(b.status.textContent, '검색 결과 2개 / 전체 6개');
  }

  b.search('발표 없는단어');
  assert.equal(b.visible().length, 0);

  b.search(' \t\n ');
  assert.equal(b.visible().length, 6);
  assert.equal(b.status.textContent, '전체 작업 6개');
});
