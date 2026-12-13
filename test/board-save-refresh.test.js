import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPatchQueue } from '../public/js/save-queue.js';

const source = readFileSync(
  new URL('../public/js/board.js', import.meta.url), 'utf8'
).replace(/^import .*;\r?$/gm, '');

const tick = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));

function browser() {
  let active = null;
  let rejectRefresh = false;
  const listeners = new Map();
  const requests = [];
  const db = {
    members: [
      { id: 'm1', name: '팀원 하나', availableHours: 5 },
      { id: 'm2', name: '팀원 둘', availableHours: 8 }
    ],
    tasks: [{
      id: 't1', title: '발표 준비', status: 'TODO',
      parentId: null, assigneeId: null, dueDate: null, hours: 2
    }]
  };

  function element(tag) {
    return {
      tagName: tag.toUpperCase(), children: [], dataset: {},
      className: '', events: new Map(), parentElement: null,
      connected: false, style: { setProperty() {} },
      _text: '', _value: undefined, _defaultValue: '',

      get isConnected() {
        return this.connected || Boolean(this.parentElement?.isConnected);
      },

      get value() {
        if (this._value !== undefined) return this._value;
        if (this.tagName === 'SELECT') {
          return (this.children.find((node) => node.selected) ??
            this.children[0])?.value ?? '';
        }
        return '';
      },

      set value(value) {
        this._value = String(value);
      },

      get defaultValue() {
        return this._defaultValue;
      },

      set defaultValue(value) {
        this._defaultValue = String(value);
        this._value = String(value);
      },

      get textContent() {
        return this._text +
          this.children.map((node) => node.textContent).join('');
      },

      set textContent(value) {
        for (const child of this.children) child.parentElement = null;
        this.children = [];
        this._text = String(value);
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

      focus() {
        active = this;
      },

      querySelectorAll(selector) {
        const found = [];

        const matches = (node) => {
          const focus = selector.match(/^\[data-focus="([^"]+)"\]$/);
          if (focus) return node.dataset.focus === focus[1];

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
            if (matches(child)) found.push(child);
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

  const root = element('main');
  root.connected = true;
  const nodes = new Map();

  for (const id of ['tasks', 'members', 'app-error']) {
    const node = element(id === 'app-error' ? 'p' : 'section');
    if (id !== 'app-error') node.append(element('h2'));
    root.append(node);
    nodes.set(`#${id}`, node);
  }

  async function data() {
    for (const callback of listeners.get('data') ?? []) {
      await callback({ detail: clone(db) });
    }
  }

  vm.runInNewContext(source, {
    document: {
      get activeElement() {
        return active;
      },
      createElement: element,
      querySelector: (selector) =>
        nodes.get(selector) ?? root.querySelector(selector),
      addEventListener(type, callback) {
        const callbacks = listeners.get(type) ?? [];
        callbacks.push(callback);
        listeners.set(type, callbacks);
      }
    },
    localStorage: {
      getItem: () => null,
      setItem() {}
    },
    savedRoom: () => ({ memberId: 'm1' }),
    roomsEnabled: async () => true,
    createPatchQueue,
    setTimeout,

    refresh: async () => {
      if (rejectRefresh) {
        rejectRefresh = false;
        throw new Error('화면 갱신 실패');
      }
      await data();
    },

    api(path, options) {
      return new Promise((resolve, reject) => requests.push({
        succeed() {
          const records = path.startsWith('/api/members/')
            ? db.members
            : db.tasks;

          const record = records.find(
            (item) => item.id === path.split('/').at(-1)
          );

          Object.assign(record, options.body);
          resolve(clone(record));
        },

        fail() {
          reject(new Error('저장 실패'));
        }
      }));
    }
  });

  const control = (key) =>
    root.querySelector(`[data-focus="${key}"]`);

  const errorFor = (key) => {
    for (let node = control(key); node; node = node.parentElement) {
      const error = node.querySelector('.msg-error');
      if (error) return error;
    }
    return null;
  };

  return {
    requests, data, control, errorFor,

    failNextRefresh() {
      rejectRefresh = true;
    },

    change(key, value) {
      const input = control(key);
      input.focus();
      input.value = value;

      if (input.tagName === 'INPUT') {
        input.valueAsNumber = Number(value);
      }

      return input.events.get('change')();
    }
  };
}

for (const [label, key, firstValue, lastValue] of [
  ['상태', 'status-t1', 'DOING', 'DONE'],
  ['담당자', 'assignee-t1', 'm1', 'm2'],
  ['가능한 시간', 'hours-m1', '10', '20']
]) {
  test(`${label}: 첫 저장 뒤 화면이 바뀌어도 마지막 실패를 현재 화면에 표시한다`, async () => {
    const b = browser();
    await b.data();

    const original = b.control(key);
    const first = b.change(key, firstValue);
    const last = b.change(key, lastValue);

    await tick();
    assert.equal(b.requests.length, 1);

    b.requests[0].succeed();
    await first;
    await tick();

    assert.notEqual(b.control(key), original);
    assert.equal(original.isConnected, false);
    assert.equal(b.requests.length, 2);

    b.requests[1].fail();
    await last;

    assert.equal(b.control(key).value, firstValue);
    assert.equal(b.errorFor(key).textContent, '저장 실패');
    assert.equal(b.errorFor(key).isConnected, true);

    await b.data();
    assert.equal(b.errorFor(key).textContent, '저장 실패');
  });
}

test('다시 그린 입력칸에서 새로 선택하면 이전 실패가 최신 선택을 되돌리지 않는다', async () => {
  const b = browser();
  await b.data();

  const first = b.change('status-t1', 'DOING');
  const second = b.change('status-t1', 'DONE');

  await tick();
  b.requests[0].succeed();
  await first;
  await tick();

  const third = b.change('status-t1', 'TODO');

  b.requests[1].fail();
  await second;
  await tick();

  assert.equal(b.control('status-t1').value, 'TODO');
  assert.equal(b.errorFor('status-t1').textContent, '');
  assert.equal(b.requests.length, 3);

  b.requests[2].succeed();
  await third;

  assert.equal(b.control('status-t1').value, 'TODO');
  assert.equal(b.errorFor('status-t1').textContent, '');
});

test('화면 갱신이 실패해도 직전 저장 성공값으로 되돌린다', async () => {
  const b = browser();
  await b.data();

  b.failNextRefresh();
  const first = b.change('status-t1', 'DOING');

  await tick();
  b.requests[0].succeed();
  await first;

  assert.equal(
    b.errorFor('status-t1').textContent,
    '화면 갱신 실패'
  );

  const last = b.change('status-t1', 'DONE');

  await tick();
  b.requests[1].fail();
  await last;

  assert.equal(b.control('status-t1').value, 'DOING');
  assert.equal(b.errorFor('status-t1').textContent, '저장 실패');
});
