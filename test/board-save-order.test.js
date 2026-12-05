import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { createPatchQueue } from '../public/js/save-queue.js';

const source = readFileSync(
  new URL('../public/js/board.js', import.meta.url),
  'utf8'
).replace(/^import .*;\r?$/gm, '');

const tick = () => new Promise((resolve) => setImmediate(resolve));

function browser() {
  const requests = [];
  const saved = new Map();

  function element(tag) {
    return {
      tagName: tag.toUpperCase(),
      children: [],
      dataset: {},
      style: { setProperty() {} },
      events: new Map(),
      value: '',
      disabled: false,
      textContent: '',
      append(...children) {
        this.children.push(...children);
      },
      addEventListener(type, callback) {
        this.events.set(type, callback);
      }
    };
  }

  const context = vm.createContext({
    document: {
      createElement: element,
      querySelector: () => null,
      addEventListener() {}
    },
    localStorage: { getItem: () => null },
    createPatchQueue,
    refresh: async () => {},
    roomsEnabled: async () => true,
    savedRoom: () => null,
    api(path, options) {
      return new Promise((resolve, reject) => {
        requests.push({
          path,
          body: options.body,
          succeed() {
            const next = { ...saved.get(path), ...options.body };
            saved.set(path, next);
            resolve(next);
          },
          fail() {
            reject(new Error('저장 실패'));
          }
        });
      });
    }
  });

  vm.runInContext(source, context);

  function card(id) {
    const task = {
      id,
      title: id,
      status: 'TODO',
      assigneeId: null,
      hours: 2,
      dueDate: null,
      parentId: null
    };
    const members = [
      { id: 'm1', name: '팀원 하나' },
      { id: 'm2', name: '팀원 둘' }
    ];

    saved.set(`/api/tasks/${id}`, { ...task });
    context.fixture = { task, members };

    const node = vm.runInContext(
      'taskCard(fixture.task, fixture.members, [fixture.task])',
      context
    );
    const controls = [];
    const errors = [];

    const walk = (item) => {
      if (!item || typeof item !== 'object') return;
      if (item.tagName === 'SELECT') controls.push(item);
      if (item.role === 'alert') errors.push(item);
      for (const child of item.children ?? []) walk(child);
    };

    walk(node);

    return {
      status: controls[0],
      assignee: controls[1],
      error: errors[0]
    };
}

  function change(control, value) {
    control.value = value;
    return control.events.get('change')();
  }

  return { requests, saved, card, change };
}

test('상태를 연속 변경해도 앞 저장이 끝난 뒤 마지막 상태를 저장한다', async () => {
  const b = browser();
  const { status } = b.card('t1');
  const first = b.change(status, 'DOING');
  const last = b.change(status, 'DONE');

  await tick();
  assert.equal(status.disabled, false);
  assert.equal(b.requests.length, 1);
  assert.equal(b.requests[0].body.status, 'DOING');

  b.requests[0].succeed();
  await first;
  await tick();

  assert.equal(b.requests.length, 2);
  assert.equal(b.requests[1].body.status, 'DONE');

  b.requests[1].succeed();
  await last;
  assert.equal(b.saved.get('/api/tasks/t1').status, 'DONE');
});

test('담당자를 연속 변경하면 마지막에 고른 담당자가 저장된다', async () => {
  const b = browser();
  const { assignee } = b.card('t1');
  const first = b.change(assignee, 'm1');
  const last = b.change(assignee, 'm2');

  await tick();
  assert.equal(b.requests.length, 1);

  b.requests[0].succeed();
  await first;
  await tick();

  assert.equal(b.requests[1].body.assigneeId, 'm2');
  b.requests[1].succeed();
  await last;
  assert.equal(b.saved.get('/api/tasks/t1').assigneeId, 'm2');
});

test('앞 저장이 실패해도 뒤에 선택한 상태는 이어서 저장한다', async () => {
  const b = browser();
  const { status, error } = b.card('t1');
  const first = b.change(status, 'DOING');
  const last = b.change(status, 'DONE');

  await tick();
  b.requests[0].fail();
  await first;
  await tick();

  assert.equal(b.requests.length, 2);
  assert.equal(status.value, 'DONE');
  assert.equal(error.textContent, '');
  assert.equal(b.requests[1].body.status, 'DONE');

  b.requests[1].succeed();
  await last;

  assert.equal(b.saved.get('/api/tasks/t1').status, 'DONE');
});

test('다른 작업의 저장은 앞 작업의 응답을 기다리지 않는다', async () => {
  const b = browser();
  const first = b.change(b.card('t1').status, 'DOING');
  const second = b.change(b.card('t2').status, 'DONE');

  await tick();
  assert.equal(b.requests.length, 2);

  b.requests[1].succeed();
  await second;
  assert.equal(b.saved.get('/api/tasks/t2').status, 'DONE');

  b.requests[0].succeed();
  await first;
  assert.equal(b.saved.get('/api/tasks/t1').status, 'DOING');
});

test('마지막 저장이 실패하면 선택값을 되돌리고 오류를 표시한다', async () => {
  const b = browser();
  const { assignee, error } = b.card('t1');
  const request = b.change(assignee, 'm1');

  await tick();
  b.requests[0].fail();
  await request;

  assert.equal(assignee.value, '');
  assert.equal(error.textContent, '저장 실패');
});
