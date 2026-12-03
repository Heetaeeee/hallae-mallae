import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/lib/seed.js';
import { validateMember, validateTask } from '../src/lib/validate.js';

test('데모 데이터는 서버 검사를 통과하고 id 가 겹치지 않는다', () => {
  const { members, tasks } = seed();
  const memberIds = members.map((m) => m.id);
  const taskIds = tasks.map((t) => t.id);
  assert.equal(new Set([...memberIds, ...taskIds]).size, memberIds.length + taskIds.length);
  for (const m of members) assert.ok(validateMember(m).ok);
  for (const t of tasks) {
    const { title, status, assigneeId, parentId, dueDate, hours } = t;
    assert.ok(validateTask({ title, status, assigneeId, parentId, dueDate, hours }, { memberIds, taskIds }).ok, t.title);
  }
});
