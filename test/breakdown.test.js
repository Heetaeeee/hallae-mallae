import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { parseSubtasks } from '../src/lib/breakdown.js';
import { callLimiter, createBreakdownRouter } from '../src/routes/breakdown.js';

test('JSON 배열을 제목 배열로 읽는다', () => {
  assert.deepEqual(parseSubtasks('["발표 자료 제작","발표 대본 작성"]', '발표 준비'),
    ['발표 자료 제작', '발표 대본 작성']);
});
test('앞뒤 설명과 코드 펜스를 무시한다', () => {
  assert.deepEqual(parseSubtasks('네, 제안합니다.\n```json\n["자료 조사"]\n```', '보고서'),
    ['자료 조사']);
});
test('JSON이 아니면 빈 배열', () => {
  assert.deepEqual(parseSubtasks('죄송합니다', '보고서'), []);
});
test('배열이 아니면 빈 배열', () => {
  assert.deepEqual(parseSubtasks('{"a":1}', '보고서'), []);
});
test('문자열이 아닌 원소는 버린다', () => {
  assert.deepEqual(parseSubtasks('["자료 조사", 3, null]', '보고서'), ['자료 조사']);
});
test('번호와 공백을 떼어낸다', () => {
  assert.deepEqual(parseSubtasks('["1. 자료 조사 ", "- 초안 작성"]', '보고서'),
    ['자료 조사', '초안 작성']);
});
test('빈 문자열과 40자 초과는 버린다', () => {
  assert.deepEqual(parseSubtasks(JSON.stringify(['', '가'.repeat(41), '초안 작성']), '보고서'),
    ['초안 작성']);
});
test('중복과 상위 작업 제목은 버린다', () => {
  assert.deepEqual(parseSubtasks('["보고서","초안 작성","초안 작성"]', '보고서'), ['초안 작성']);
});
test('7개까지만 남긴다', () => {
  const raw = JSON.stringify(Array.from({ length: 10 }, (_, i) => `작업 ${i}`));
  assert.equal(parseSubtasks(raw, '보고서').length, 7);
});
test('제목에 섞인 시간 표기는 떼어낸다 — 숫자는 AI 를 거치지 않는다', () => {
  assert.deepEqual(parseSubtasks('["대본 작성 (3시간)","자료 조사 2h","발표 연습 30분","2차 리허설"]', '발표 준비'),
    ['대본 작성', '자료 조사', '발표 연습', '2차 리허설']);
});
test('시간 단위가 단어의 일부면 지우지 않는다', () => {
  assert.deepEqual(parseSubtasks('["30분량 자료 검토","2시간표 비교","3hours","10h작업"]', '보고서'),
    ['30분량 자료 검토', '2시간표 비교', '10h작업']);
});

test('AI 호출 제한 — 1분 · 하루 한도를 넘으면 막고, 1분이 지나면 다시 연다', () => {
  let t = 0;
  const allow = callLimiter({ perMinute: 2, perDay: 3, now: () => t });
  assert.deepEqual([allow(), allow(), allow()], [true, true, false]);
  t = 60_000;
  assert.equal(allow(), true);
  assert.equal(allow(), false); // 하루 3번을 다 씀
  t = 24 * 60 * 60 * 1000 + 1;
  assert.equal(allow(), true); // 하루가 지나 처음 두 번이 빠짐
});

test('제한에 걸리면 AI 를 부르지 않고 직접 입력(fallback)으로 답한다', async () => {
  let calls = 0;
  const app = express();
  app.use(express.json());
  app.use('/api/breakdown', createBreakdownRouter({
    ask: async () => { calls += 1; return '["자료 조사","대본"]'; },
    allow: callLimiter({ perMinute: 1, perDay: 10 })
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/breakdown`;
  const post = async () => (await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '발표' })
  })).json();
  try {
    assert.equal((await post()).source, 'ai');
    assert.deepEqual(await post(), { subtasks: [], source: 'fallback' });
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
