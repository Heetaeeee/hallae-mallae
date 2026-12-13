import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'hallae-health-'));
const file = join(dir, 'db.json');
const previousDataDir = process.env.DATA_DIR;
const previousRoomsEnabled = process.env.ROOMS_ENABLED;
const legacy = { members: [], tasks: [] };
let server;

// 실제 앱을 불러오기 전에 테스트 전용 저장 위치를 지정한다.
process.env.DATA_DIR = dir;
process.env.ROOMS_ENABLED = '1';

after(async () => {
  try {
    if (server) {
      await new Promise((done, reject) => {
        server.close((error) => error ? reject(error) : done());
      });
    }
  } finally {
    if (previousDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDir;

    if (previousRoomsEnabled === undefined) delete process.env.ROOMS_ENABLED;
    else process.env.ROOMS_ENABLED = previousRoomsEnabled;

    const expectedPrefix = resolve(tmpdir()) + sep + 'hallae-health-';
    assert.ok(resolve(dir).startsWith(expectedPrefix));
    rmSync(dir, { recursive: true, force: true });
  }
});

const { default: app } = await import('../src/app.js');
server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;

beforeEach(() => {
  process.env.ROOMS_ENABLED = '1';
  rmSync(file, { force: true });
});

async function get(path = '/api/health', headers = {}) {
  const response = await fetch(base + path, { headers });

  return {
    status: response.status,
    body: await response.json(),
    cacheControl: response.headers.get('cache-control')
  };
}

function assertFileUnchanged(content) {
  assert.equal(readFileSync(file, 'utf8'), content);
  assert.deepEqual(readdirSync(dir), ['db.json']);
}

function roomStore() {
  return {
    schemaVersion: 1,
    defaultRoom: 'ABC234',
    rooms: {
      ABC234: {
        name: '비공개 팀',
        size: 1,
        demo: false,
        createdAt: '2026-12-14T00:00:00.000Z',
        members: [
          { id: 'm1', name: '비공개 이름', availableHours: 10 }
        ],
        tasks: []
      }
    }
  };
}

test('방 기능이 켜져 있어도 건강 검사는 방 코드 없이 동작하고 파일을 이전하지 않는다', async () => {
  const content = JSON.stringify(legacy, null, 2);
  writeFileSync(file, content, 'utf8');

  const result = await get();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { status: 'ok' });
  assert.equal(result.cacheControl, 'no-store');

  const invalidHeader = await get('/api/health', {
    'X-Room-Code': 'invalid'
  });

  assert.equal(invalidHeader.status, 200);
  assert.deepEqual(invalidHeader.body, { status: 'ok' });

  const protectedResult = await get('/api/tasks');
  assert.equal(protectedResult.status, 400);
  assert.equal(protectedResult.body.code, 'ROOM_REQUIRED');

  assertFileUnchanged(content);
});

test('방별 저장 형식은 200이고 응답에 팀 데이터를 포함하지 않는다', async () => {
  const content = JSON.stringify(roomStore(), null, 2);
  writeFileSync(file, content, 'utf8');

  const result = await get();

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { status: 'ok' });
  assertFileUnchanged(content);
});

test('JSON 손상은 503이고 원본을 보존하며 파일을 복구하면 다시 200이다', async () => {
  const content = '{broken';
  writeFileSync(file, content, 'utf8');

  const result = await get();

  assert.equal(result.status, 503);
  assert.deepEqual(result.body, { status: 'unavailable' });
  assert.equal(result.cacheControl, 'no-store');
  assertFileUnchanged(content);

  const repaired = JSON.stringify(legacy);
  writeFileSync(file, repaired, 'utf8');

  const recovered = await get();

  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.body, { status: 'ok' });
  assertFileUnchanged(repaired);
});

test('기존 데이터와 방별 데이터의 잘못된 구조는 503이고 원본을 보존한다', async () => {
  const missingDefault = roomStore();
  missingDefault.defaultRoom = 'ZZZ999';

  const invalidRoom = roomStore();
  invalidRoom.rooms.ABC234.createdAt = 'invalid-date';

  const cases = [
    null,
    { members: [], tasks: {} },
    { schemaVersion: 1, members: [], tasks: [] },
    missingDefault,
    invalidRoom
  ];

  for (const invalid of cases) {
    const content = JSON.stringify(invalid);
    writeFileSync(file, content, 'utf8');

    const result = await get();

    assert.equal(result.status, 503);
    assert.deepEqual(result.body, { status: 'unavailable' });
    assertFileUnchanged(content);
  }
});

test('저장 파일이 없으면 503이고 빈 파일이나 백업을 만들지 않는다', async () => {
  assert.equal(existsSync(file), false);

  const result = await get();

  assert.equal(result.status, 503);
  assert.deepEqual(result.body, { status: 'unavailable' });
  assert.equal(result.cacheControl, 'no-store');
  assert.equal(existsSync(file), false);
  assert.deepEqual(readdirSync(dir), []);
});

test('방 기능이 꺼져 있어도 건강 검사가 동작하고 기존 파일을 변경하지 않는다', async () => {
  process.env.ROOMS_ENABLED = '0';

  const content = JSON.stringify(legacy, null, 2);
  writeFileSync(file, content, 'utf8');

  const result = await get();

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { status: 'ok' });
  assertFileUnchanged(content);
});
