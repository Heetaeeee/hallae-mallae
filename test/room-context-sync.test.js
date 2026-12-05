import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(
  new URL('../public/js/api.js', import.meta.url),
  'utf8'
).replace(/\bexport\s+/g, '');

const firstRoom = {
  code: 'AAAAAA',
  roomName: '첫 방',
  memberId: 'm1',
  memberName: '첫 팀원'
};

const secondRoom = {
  code: 'BBBBBB',
  roomName: '둘째 방',
  memberId: 'm2',
  memberName: '둘째 팀원'
};

const response = (body, ok = true) => ({
  ok,
  json: async () => body
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function browser() {
  let stored = JSON.stringify(firstRoom);
  let reloads = 0;
  const windowEvents = new Map();
  const documentEvents = new Map();
  const nodes = new Map();

  function element() {
    return {
      children: [],
      events: new Map(),
      value: '',
      textContent: '',
      append(...children) {
        this.children.push(...children);
      },
      after() {},
      focus() {},
      addEventListener(type, callback) {
        this.events.set(type, callback);
      }
    };
  }

  const document = {
    createElement: element,
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, element());
      return nodes.get(selector);
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, callback) {
      documentEvents.set(type, callback);
    },
    dispatchEvent() {}
  };

  const context = vm.createContext({
    document,
    window: {
      addEventListener(type, callback) {
        windowEvents.set(type, callback);
      }
    },
    location: {
      pathname: '/board.html',
      href: '',
      reload() {
        reloads += 1;
      }
    },
    localStorage: {
      getItem() {
        return stored;
      },
      setItem(key, value) {
        stored = value;
      },
      removeItem() {
        stored = null;
      }
    },
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    fetch: async () => response({})
  });

  vm.runInContext(source, context);

  return {
    context,
    run(code) {
      return vm.runInContext(code, context);
    },
    setRoom(room) {
      stored = room === null ? null : JSON.stringify(room);
    },
    saved() {
      return JSON.parse(stored);
    },
    storage(key = 'hallae:room') {
      windowEvents.get('storage')({ key });
    },
    data(detail) {
      return documentEvents.get('data')({ detail });
    },
    reloads() {
      return reloads;
    }
  };
}

test('다른 탭에서 방이 바뀌면 새 요청을 보내지 않고 다시 불러온다', async () => {
  const b = browser();
  let calls = 0;

  b.context.fetch = async () => {
    calls += 1;
    return response([]);
  };

  b.setRoom(secondRoom);

  await assert.rejects(
    b.run("api('/api/tasks')"),
    /참여 정보가 바뀌어/
  );

  assert.equal(calls, 0);
  assert.equal(b.reloads(), 1);
  assert.deepEqual(b.saved(), secondRoom);
});

test('이전 방의 오류 응답이 늦게 와도 새 방 참여 정보를 지우지 않는다', async () => {
  const b = browser();
  const pending = deferred();

  b.context.fetch = () => pending.promise;
  const request = b.run("api('/api/tasks')");

  b.setRoom(secondRoom);
  pending.resolve(response({
    code: 'ROOM_NOT_FOUND',
    error: '방을 찾을 수 없습니다.'
  }, false));

  await assert.rejects(request, /참여 정보가 바뀌어/);

  assert.deepEqual(b.saved(), secondRoom);
  assert.equal(b.context.location.href, '');
  assert.equal(b.reloads(), 1);
});

test('이름만 바뀌면 유지하고, 참여자가 바뀌면 한 번만 다시 불러온다', () => {
  const b = browser();

  b.setRoom({ ...firstRoom, memberName: '바뀐 이름' });
  b.storage();
  assert.equal(b.reloads(), 0);

  b.setRoom({ ...firstRoom, memberId: 'm3' });
  b.storage();
  b.storage();

  assert.equal(b.reloads(), 1);
});

test('참여 정보를 모두 지우면 다시 불러온다', () => {
  const b = browser();

  b.setRoom(null);
  b.storage(null);

  assert.equal(b.reloads(), 1);
});

test('정원 조회는 늦게 도착한 이전 응답을 무시한다', async () => {
  const b = browser();
  const pending = [];

  b.context.fetch = () => {
    const request = deferred();
    pending.push(request);
    return request.promise;
  };

  const older = b.run("loadSize('AAAAAA')");
  const newer = b.run("loadSize('AAAAAA')");

  pending[1].resolve(response({ size: 2, memberCount: 2 }));
  await newer;
  assert.equal(b.run('roomSize'), 2);

  pending[0].resolve(response({ size: 4, memberCount: 2 }));
  await older;
  assert.equal(b.run('roomSize'), 2);
});

test('오래된 정원 조회 실패는 최신 조회 성공을 실패로 바꾸지 않는다', async () => {
  const b = browser();
  const pending = [];

  b.context.fetch = () => {
    const request = deferred();
    pending.push(request);
    return request.promise;
  };

  const older = b.run("loadSize('AAAAAA')");
  const newer = b.run("loadSize('AAAAAA')");

  pending[1].resolve(response({ size: 2, memberCount: 2 }));
  await newer;

  pending[0].reject(new Error('이전 요청 실패'));
  await assert.doesNotReject(older);

  assert.equal(b.run('roomSize'), 2);
});

test('정원 저장은 이전 조회를 무효화하고 저장 중 새 조회를 막는다', async () => {
  const b = browser();
  const oldGet = deferred();
  const patch = deferred();
  let roomGetCalls = 0;

  b.context.fetch = (path, options) => {
    if (options.method === 'PATCH') return patch.promise;

    if (path.startsWith('/api/rooms/')) {
      roomGetCalls += 1;
      return oldGet.promise;
    }

    // 정원 저장 뒤 refresh()가 호출하는 두 조회.
    return Promise.resolve(response([]));
  };

  b.run('roomSize = 3; memberCount = 2;');

  const [, form] = b.run("sizeEditor('AAAAAA')");
  b.run('sizeInput.valueAsNumber = 2;');

  const oldRequest = b.run("loadSize('AAAAAA')");
  const saveRequest = form.events.get('submit')({
    preventDefault() {}
  });

  await b.run("loadSize('AAAAAA')");
  assert.equal(roomGetCalls, 1);

  oldGet.resolve(response({ size: 9, memberCount: 2 }));
  await oldRequest;
  assert.equal(b.run('roomSize'), 3);

  patch.resolve(response({ size: 2, memberCount: 2 }));
  await saveRequest;

  assert.equal(b.run('roomSize'), 2);
  assert.equal(b.run('memberCount'), 2);
  assert.equal(b.run('sizeSaving'), false);
});

test('본인이 삭제된 뒤 늦은 정원 응답이 와도 방 코드가 있는 입장 화면을 유지한다', async () => {
  const b = browser();
  const pending = deferred();

  b.context.fetch = () => pending.promise;

  b.run(`
    config = Promise.resolve(true);
    refresh = async () => {};
    showRoomBar = () => {};

    const originalLoadSize = loadSize;
    let pendingSize;
    loadSize = (code) => (pendingSize = originalLoadSize(code));

    start();
  `);

  await b.data({ members: [], tasks: [] });

  assert.equal(
    b.context.location.href,
    'enter.html?code=AAAAAA'
  );

  pending.resolve(response({ size: 2, memberCount: 0 }));
  await b.run('pendingSize');

  assert.equal(b.saved(), null);
  assert.equal(b.reloads(), 0);
  assert.equal(
    b.context.location.href,
    'enter.html?code=AAAAAA'
  );
});

test('나가기 뒤 늦은 응답이 와도 새로고침으로 이동을 덮지 않는다', async () => {
  const b = browser();
  const pending = deferred();

  b.context.fetch = () => pending.promise;

  b.run(`
    let pendingSize;
    const originalLoadSize = loadSize;
    loadSize = (code) => (pendingSize = originalLoadSize(code));

    let capturedBar;
    document.querySelector('header .nav').after = (bar) => {
      capturedBar = bar;
    };

    showRoomBar(savedRoom());
  `);

  b.run(
    "capturedBar.children[0].children[1].events.get('click')()"
  );

  pending.resolve(response({ size: 3, memberCount: 3 }));
  await b.run('pendingSize');

  assert.equal(b.saved(), null);
  assert.equal(b.reloads(), 0);
  assert.equal(b.context.location.href, 'enter.html');
});

test('방 오류로 이동한 뒤 다른 응답이 늦게 와도 새로고침하지 않는다', async () => {
  const b = browser();
  const pending = deferred();

  b.context.fetch = (path) => path === '/api/tasks'
    ? Promise.resolve(response({
      code: 'ROOM_NOT_FOUND',
      error: '방을 찾을 수 없습니다.'
    }, false))
    : pending.promise;

  const oldRequest = b.run("api('/api/members')");
  const rejected = assert.rejects(oldRequest);

  await assert.rejects(
    b.run("api('/api/tasks')"),
    /방을 찾을 수 없습니다/
  );

  pending.resolve(response([]));
  await rejected;

  assert.equal(b.saved(), null);
  assert.equal(b.reloads(), 0);
  assert.equal(b.context.location.href, 'enter.html');
});

test('입장 화면은 다른 탭의 방 변경·나가기에도 입력과 API 사용을 유지한다', async () => {
  const b = browser();

  b.context.location.pathname = '/enter.html';
  b.run("document.querySelector('#room-name').value = '작성 중'");

  b.setRoom(secondRoom);
  b.storage();

  await assert.doesNotReject(
    b.run("api('/api/rooms/BBBBBB')")
  );

  b.setRoom(null);
  b.storage(null);

  await assert.doesNotReject(
    b.run("api('/api/config')")
  );

  assert.equal(b.reloads(), 0);
  assert.equal(
    b.run("document.querySelector('#room-name').value"),
    '작성 중'
  );
});

test('API 오류 코드는 호출한 화면에 전달하고 방 정보는 유지한다', async () => {
  const b = browser();

  b.context.fetch = async () => response({
    code: 'PARENT_TASK_DONE',
    error: '완료를 해제한 뒤 다시 시도해 주세요.'
  }, false);

  await assert.rejects(
    b.run(
      "api('/api/tasks', { method: 'POST', body: { title: '새 작업' } })"
    ),
    (error) => {
      assert.equal(error.code, 'PARENT_TASK_DONE');
      return true;
    }
  );

  assert.deepEqual(b.saved(), firstRoom);
  assert.equal(b.context.location.href, '');
});
