import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

import { createTasksRouter } from '../src/routes/tasks.js';
import { progressPercent } from '../src/lib/progress.js';

async function setup(t, status) {
  let writes = 0;
  let db = {
    members: [],
    tasks: [{
      id: 'p',
      title: '나눌 작업',
      status,
      parentId: null,
      assigneeId: null,
      hours: 3,
      dueDate: null,
      estimates: {},
      completedAt: status === 'DONE' ? '2026-12-05T00:00:00.000Z' : null
    }]
  };

  const app = express();
  app.use(express.json());
  app.use('/api/tasks', createTasksRouter(
    () => structuredClone(db),
    (code, next) => {
      writes += 1;
      db = next;
    }
  ));

  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');

  const base = `http://127.0.0.1:${server.address().port}/api/tasks`;
  const request = async (method, suffix, body) => {
    const res = await fetch(base + suffix, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  };

  return { request, saved: () => db, writes: () => writes };
}

test('완료된 작업 아래 세부 작업 생성은 거절하고 데이터·진행률을 보존한다', async (t) => {
  const api = await setup(t, 'DONE');
  const before = structuredClone(api.saved());
  const result = await api.request('POST', '', {
    title: '새 세부 작업',
    parentId: 'p'
  });

  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'PARENT_TASK_DONE');
  assert.equal(
    result.body.error,
    '완료된 작업은 나눌 수 없습니다. 완료를 해제한 뒤 다시 시도해 주세요.'
  );
  assert.equal(api.writes(), 0);
  assert.deepEqual(api.saved(), before);
  assert.equal(progressPercent(api.saved().tasks), 100);
});

test('미완료 작업에는 세부 작업을 생성할 수 있다', async (t) => {
  const api = await setup(t, 'DOING');
  const result = await api.request('POST', '', {
    title: '새 세부 작업',
    parentId: 'p'
  });

  assert.equal(result.status, 201);
  assert.equal(result.body.parentId, 'p');
  assert.equal(result.body.status, 'TODO');
  assert.equal(api.saved().tasks.length, 2);
  assert.equal(api.writes(), 1);
});

test('제안 뒤 완료된 작업은 등록을 막고 완료를 해제하면 다시 등록할 수 있다', async (t) => {
  const api = await setup(t, 'TODO');

  const completed = await api.request('PATCH', '/p', { status: 'DONE' });
  assert.equal(completed.status, 200);
  const before = structuredClone(api.saved());
  const writes = api.writes();

  const rejected = await api.request('POST', '', {
    title: '받아 둔 제안',
    parentId: 'p'
  });

  assert.equal(rejected.status, 400);
  assert.deepEqual(api.saved(), before);
  assert.equal(api.writes(), writes);

  const reopened = await api.request('PATCH', '/p', { status: 'DOING' });
  assert.equal(reopened.status, 200);

  const created = await api.request('POST', '', {
    title: '받아 둔 제안',
    parentId: 'p'
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.parentId, 'p');
});
