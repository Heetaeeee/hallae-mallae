// 공용 API 호출 · 데이터 갱신 · 방 참여 정보 관리

// 입장 화면에서 들어간 방 — { code, roomName, memberId, memberName, demo? }
export const ROOM_KEY = 'hallae:room';

export function savedRoom() {
  try {
    return JSON.parse(localStorage.getItem(ROOM_KEY));
  } catch {
    return null;
  }
}

// 이름 변경과 구분해 방 코드·팀원 ID로 현재 화면의 참여 정보를 구분한다.
const roomIdentity = (room) => JSON.stringify([
  room?.code ?? null,
  room?.memberId ?? null
]);

const pageRoomIdentity = roomIdentity(savedRoom());
let roomContextChanged = false;

// 현재 탭에서 직접 방을 떠날 때는 늦은 응답이 이동을 덮지 않게 한다.
function leaveRoom(href) {
  roomContextChanged = true;
  latest += 1;
  sizeRequest += 1;

  try {
    localStorage.removeItem(ROOM_KEY);
  } catch {
    // 지우지 못해도 입장 화면에서 다시 고를 수 있다.
  }

  location.href = href;
}

// 다른 탭에서 방·참여자가 바뀌면 이전 화면의 요청과 응답을 사용하지 않는다.
function assertRoomContext() {
  // 입장 화면은 다른 탭의 방 데이터를 표시하지 않으므로 입력을 유지한다.
  if (
    !roomContextChanged &&
    location.pathname.endsWith('enter.html')
  ) {
    return;
  }

  if (
    !roomContextChanged &&
    roomIdentity(savedRoom()) === pageRoomIdentity
  ) {
    return;
  }

  if (!roomContextChanged) {
    roomContextChanged = true;
    latest += 1;
    sizeRequest += 1;
    location.reload();
  }

  throw new Error('다른 탭에서 참여 정보가 바뀌어 화면을 다시 불러옵니다.');
}

window.addEventListener('storage', (event) => {
  // localStorage.clear()는 key가 null이다.
  if (event.key !== ROOM_KEY && event.key !== null) return;

  try {
    assertRoomContext();
  } catch {
    // 새 참여 정보로 화면을 다시 불러오는 동안 이전 화면은 사용하지 않는다.
  }
});

// 저장된 방이 있으면 로고로 홈에 돌아간다.
export function updateBrandLinks() {
  const href = savedRoom()?.code ? './' : 'intro.html';
  document.querySelectorAll('header .brand a, header a.brand')
    .forEach((link) => { link.href = href; });
}

// 공용 방 검사에서 반환한 오류 코드로 재입장 필요 여부를 판단한다.
const NEEDS_ROOM = new Set([
  'ROOM_REQUIRED',
  'ROOM_CODE_INVALID',
  'ROOM_NOT_FOUND'
]);

export async function api(path, options) {
  assertRoomContext();

  const room = savedRoom();
  const res = await fetch(path, {
    ...options,
    // 입장 코드가 꺼져 있으면 서버가 방 코드 헤더를 무시한다.
    headers: {
      'Content-Type': 'application/json',
      ...(room?.code ? { 'X-Room-Code': room.code } : {}),
      ...options?.headers
    },
    body: options?.body ? JSON.stringify(options.body) : undefined
  });

  const data = await res.json().catch(() => ({}));

  // 요청 중 참여 정보가 바뀌었으면 이전 응답으로 화면이나 저장값을 변경하지 않는다.
  assertRoomContext();

  if (!res.ok) {
    // 입장 화면과 방 API 자체의 오류는 자동 이동하지 않고 표시한다.
    if (
      NEEDS_ROOM.has(data.code) &&
      !path.startsWith('/api/rooms') &&
      !location.pathname.endsWith('enter.html')
    ) {
      leaveRoom('enter.html');
    }

    const error = new Error(data.error ?? '요청을 처리하지 못했습니다.');
    if (typeof data.code === 'string') error.code = data.code;
    throw error;  }

  return data;
}

let latest = 0;

// members · tasks를 받아 data 이벤트를 낸다.
export async function refresh() {
  const mine = ++latest;
  const [members, tasks] = await Promise.all([
    api('/api/members'),
    api('/api/tasks')
  ]);

  // 이전 응답이 최신 화면을 덮지 않게 마지막 요청만 반영한다.
  if (mine !== latest) return;

  document.querySelector('#app-error').textContent = '';
  document.dispatchEvent(new CustomEvent('data', {
    detail: { members, tasks }
  }));
}

// 설정 조회 실패를 꺼짐으로 처리하지 않고, 다음 호출에서 다시 시도한다.
let config;

export function roomsEnabled() {
  config ??= api('/api/config').then(
    (c) => c.roomsEnabled === true,
    (error) => {
      config = undefined;
      throw error;
    }
  );
  return config;
}

const make = (tag, props, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let roomSize = null;
let memberCount = null;
let sizeInput = null;

// 정원 조회의 마지막 요청만 반영하고, 저장 중에는 조회 반영을 막는다.
let sizeRequest = 0;
let sizeSaving = false;

function drawSize() {
  const box = document.querySelector('#room-size');
  if (!box || roomSize === null) return;

  const count = memberCount ?? 0;
  box.textContent = `${count} / ${roomSize}명 입장` +
    (count < roomSize ? ' — 정원이 다 차야 추정이 공개됩니다' : '');
}

function sizeEditor(code) {
  const show = make('button', {
    type: 'button',
    className: 'btn btn--quiet btn--s',
    textContent: '정원 바꾸기'
  });
  const input = make('input', {
    type: 'number',
    min: '1',
    max: '20',
    step: '1',
    inputMode: 'numeric'
  });
  sizeInput = input;

  const save = make('button', {
    type: 'submit',
    className: 'btn btn--primary btn--s',
    textContent: '저장'
  });
  const cancel = make('button', {
    type: 'button',
    className: 'btn btn--quiet btn--s',
    textContent: '취소'
  });
  const error = make('p', {
    className: 'msg-error',
    role: 'alert'
  });
  const form = make('form', {
    className: 'row',
    noValidate: true,
    hidden: true
  },
    make('label', { className: 'field field--s' }, '정원(명)', input),
    save,
    cancel
  );

  const toggle = (open) => {
    form.hidden = !open;
    show.hidden = open;
    error.textContent = '';

    if (open) {
      input.value = roomSize ?? '';
      input.min = String(Math.max(memberCount ?? 1, 1));
      input.focus();
    } else {
      show.focus();
    }
  };

  show.addEventListener('click', () => toggle(true));
  cancel.addEventListener('click', () => toggle(false));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (sizeSaving) return;

    sizeSaving = true;
    sizeRequest += 1;
    save.disabled = true;
    error.textContent = '';

    try {
      const updated = await api(`/api/rooms/${encodeURIComponent(code)}`, {
        method: 'PATCH',
        body: { size: input.valueAsNumber }
      });

      roomSize = updated.size;
      memberCount = updated.memberCount;

      drawSize();
      toggle(false);

      // 저장 완료 후 시작한 조회는 새 정원을 반영할 수 있다.
      sizeSaving = false;
      await refresh();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      sizeSaving = false;
      save.disabled = false;
    }
  });

  return [show, form, error];
}

function showRoomBar(room) {
  const leave = make('button', {
    type: 'button',
    className: 'btn btn--quiet btn--s',
    textContent: '나가기'
  });

  leave.addEventListener('click', () => {
    leaveRoom('enter.html');
  });

  const text = make('span', {
    id: 'room-who',
    textContent: `${room.roomName} · ${room.memberName}`
  });
  const [show, form, error] = sizeEditor(room.code);
  const bar = make('div', { className: 'stack sub' },
    make('div', { className: 'between' }, text, leave),
    make('div', { className: 'row', style: 'align-items: center' },
      make('span', { id: 'room-size' }),
      show,
      form
    ),
    error,
    room.demo
      ? make('p', {
        textContent: '체험 방 — 임시 방이라 생성 후 24시간이 지났거나 체험 방이 많으면 새 체험 방 생성 시 삭제될 수 있습니다. 실제 팀은 나가기 후 새 방을 만들어 주세요.'
      })
      : ''
  );

  document.querySelector('header .nav')?.after(bar);

  // 방 정보를 못 받으면 정원 변경 버튼만 숨긴다.
  loadSize(room.code).catch(() => { show.hidden = true; });
}

// 팀원 삭제나 다른 참여자의 정원 변경을 반영한다.
async function loadSize(code) {
  if (sizeSaving) return;

  const request = ++sizeRequest;

  try {
    const r = await api(`/api/rooms/${encodeURIComponent(code)}`);

    // 이전 조회나 정원 저장 전에 시작한 조회는 무시한다.
    if (request !== sizeRequest) return;

    if (sizeInput && sizeInput.value === String(roomSize)) {
      sizeInput.value = r.size;
    }

    roomSize = r.size;
    memberCount ??= r.memberCount;
    drawSize();
  } catch (error) {
    // 오래된 요청의 실패가 최신 화면의 버튼까지 숨기지 않게 한다.
    if (request !== sizeRequest) return;
    throw error;
  }
}

function showConfigError(error) {
  const retry = make('button', {
    type: 'button',
    className: 'btn btn--s',
    textContent: '다시 시도'
  });
  retry.addEventListener('click', () => location.reload());

  // #app-error는 데이터 갱신 시 지워지므로 별도 안내를 둔다.
  const box = make('p', {
    className: 'msg-error',
    role: 'alert'
  });
  box.append(`설정을 불러오지 못했습니다. ${error.message} `, retry);
  document.querySelector('#app-error')?.after(box);
}

// 각 화면이 data 이벤트를 듣기 시작한 뒤 호출한다.
export function start() {
  updateBrandLinks();

  const room = savedRoom();
  roomsEnabled().then((on) => {
    if (on && room) showRoomBar(room);
  }, showConfigError);

  document.addEventListener('data', async ({ detail }) => {
    if (!room?.memberId) return;

    const on = await roomsEnabled().catch(() => false);
    if (!on) return;

    // 기다리는 동안 다른 탭에서 방이 바뀌었다면 이전 방 정보로 저장하지 않는다.
    if (
      roomContextChanged ||
      roomIdentity(savedRoom()) !== pageRoomIdentity
    ) {
      return;
    }

    memberCount = detail.members.length;
    drawSize();
    loadSize(room.code).catch(() => {});

    const me = detail.members.find((m) => m.id === room.memberId);

    if (me) {
      if (me.name === room.memberName) return;

      room.memberName = me.name;
      try {
        localStorage.setItem(ROOM_KEY, JSON.stringify(room));
      } catch {
        // 저장 실패 시에도 현재 화면의 머리말은 갱신한다.
      }

      const who = document.querySelector('#room-who');
      if (who) who.textContent = `${room.roomName} · ${room.memberName}`;
      return;
    }

    // 내가 팀원 목록에서 지워졌으면 해당 방의 입장 화면으로 이동한다.
    leaveRoom(`enter.html?code=${encodeURIComponent(room.code)}`);
  });

  const load = () => refresh().catch((error) => {
    document.querySelector('#app-error').textContent =
      `데이터를 불러오지 못했습니다. ${error.message}`;
  });

  load();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load();
  });
}
