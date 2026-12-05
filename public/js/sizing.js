// A 김권섭 — #breakdown (큰 작업 나누기) · #sizing (크기 추정), sizing.html
// 서버에서 온 글자는 전부 textContent 로만 넣는다. 추정값은 GET /api/estimates 의 요약만 쓴다.
import { api, refresh, savedRoom } from './api.js';

const slot = document.querySelector('#sizing');
const LAST_MEMBER = 'sizing:lastMember';
const COLLAPSED = 'sizing:collapsed'; // 접어 둔 묶음 '칸:큰 작업 id' 목록 — 다시 그리거나 새로고침해도 접힌 채로

// el('p', { className: 'sub' }, '글자', 다른요소) — 문자열 자식은 글자로만 들어간다
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

function field(label, input, className = 'field') {
  return el('label', { className }, label, input);
}

// 네트워크 오류(서버에 닿지 못함)는 브라우저 영어 문장(Failed to fetch)이라 바꿔 보여 준다. 서버 오류는 서버 문장 그대로
const messageOf = (error) => (error instanceof TypeError ? '서버에 연결하지 못했습니다.' : error.message);

// 폼은 noValidate — 브라우저 기본 경고 대신 서버의 안내 문장을 폼 아래에 띄운다 (보드와 같게)
// 버튼을 잠근 채 요청 → 성공하면 refresh, 실패하면 서버 문장을 errorBox 에 띄우고 입력칸은 그대로 둔다
async function act(button, errorBox, fn) {
  button.disabled = true;
  errorBox.textContent = '';
  try {
    await fn();
    await refresh();
  } catch (error) {
    errorBox.textContent = messageOf(error);
  } finally {
    button.disabled = false;
  }
}

const nameOf = (members, id) => members.find((m) => m.id === id)?.name ?? '지금은 없는 팀원';

// 칩 색 번호는 팀원 목록 순서 (보드와 같게)
function who(members, id) {
  const i = members.findIndex((m) => m.id === id);
  const n = (i % 6) + 1;
  const chip = el('span', { className: n === 1 ? 'avatar' : `avatar avatar--${n}`, ariaHidden: 'true' }, nameOf(members, id).slice(0, 1));
  return el('span', { className: 'who' }, chip, nameOf(members, id));
}

// 보드(board.js)와 같은 날짜 단위 계산
function daysLeft(dueDate) {
  if (!dueDate) return null;
  const today = new Date().toLocaleDateString('sv-SE');
  const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((utc(dueDate) - utc(today)) / 86_400_000);
}

// 입장 화면에서 고른 팀원 — 이 방 팀원이면 그 사람으로 제출하고 "누구" 칸을 없앤다 (신원 확인은 하지 않음)
// 입장 코드가 꺼져 있거나(설정을 못 불러온 때 포함) 저장된 팀원이 지워졌으면 null → 예전처럼 고르는 칸
let roomsEnabled = false;
function enteredMember(members) {
  if (!roomsEnabled) return null; // 꺼져 있어도 예전 입장 정보는 브라우저에 남아 있을 수 있다 (#63 리뷰)
  const id = savedRoom()?.memberId;
  return members.some((m) => m.id === id) ? id : null;
}

function rememberedMember() {
  try { return localStorage.getItem(LAST_MEMBER); } catch { return null; }
}
function rememberMember(id) {
  try { localStorage.setItem(LAST_MEMBER, id); } catch { /* 저장 못 해도 고르기만 다시 하면 된다 */ }
}

// 저장 못 하는 브라우저에서도 이 페이지를 보는 동안은 접힌 상태를 기억한다
const collapsed = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED) ?? '[]')); } catch { return new Set(); }
})();
function saveCollapsed() {
  try { localStorage.setItem(COLLAPSED, JSON.stringify([...collapsed])); } catch { /* 새로고침하면 다시 펼쳐질 뿐 */ }
}

// ---------- 카드 머리: 보드와 같은 모양 (제목 · 세부 작업 · 배지 순서 마감 → 크기 → 담당) ----------

// inGroup: 큰 작업 묶음 안에 그릴 때는 묶음 제목이 이미 말해 주므로 "↳ …의 세부 작업" 줄을 뺀다
function cardHead(task, tasks, members, inGroup = false) {
  const parent = inGroup ? null : tasks.find((t) => t.id === task.parentId);
  const d = task.status === 'DONE' ? null : daysLeft(task.dueDate);
  const badges = el('div', { className: 'badges' },
    d === null ? null
      : d < 0 ? el('span', { className: 'badge badge--over' }, `지남 ${-d}일`)
      : el('span', { className: 'badge' }, d === 0 ? 'D-day' : `D-${d}`),
    task.hours == null ? el('span', { className: 'badge badge--todo' }, '크기 미정')
      : el('span', { className: 'badge badge--team' }, `${task.hours}시간 확정`),
    task.assigneeId ? el('span', { className: 'badge badge--team' }, `담당 ${nameOf(members, task.assigneeId)}`)
      : el('span', { className: 'badge badge--todo' }, '담당 미정'));
  return [
    el('h3', {}, task.title),
    parent ? el('p', { className: 'sub' }, `↳ ${parent.title}의 세부 작업`) : null,
    badges,
  ];
}

// ---------- 추정 입력 줄: (누구) · 예상 시간 · 근거 ----------

function estimateForm(task, members, { label, primary, preferIds }) {
  // 체험 방은 혼자 둘러보므로 예시 팀원을 골라 대신 내고 크기 확정까지 해 볼 수 있게 한다. 아직 안 낸 사람을 먼저 고른다
  const demo = savedRoom()?.demo === true;
  const me = demo ? null : enteredMember(members);
  const remembered = rememberedMember();
  const pick = demo ? preferIds[0] ?? members[0].id : members.some((m) => m.id === remembered) ? remembered : preferIds[0] ?? members[0].id;
  // name 은 다시 그릴 때 입력값을 되살리는 열쇠, default* 는 "사람이 고친 칸"을 가려내는 기준 (fill 참고)
  const memberSelect = el('select', { name: `${task.id}:who` }, ...members.map((m) => el('option', { value: m.id, defaultSelected: m.id === pick }, m.name)));
  const hours = el('input', { name: `${task.id}:hours`, type: 'number', min: '0.5', step: 'any', required: true, inputMode: 'decimal' });
  const reason = el('input', { name: `${task.id}:reason`, maxLength: 100, placeholder: '왜 이 시간인가요? 예: 슬라이드 10장 기준' });
  const button = el('button', { className: primary ? 'btn btn--primary' : 'btn', type: 'submit' }, label);
  const error = el('p', { className: 'msg-error', role: 'alert' });

  const form = el('form', { className: 'stack', noValidate: true },
    me ? el('p', { className: 'sub' }, `${nameOf(members, me)} 님의 추정으로 제출합니다.`) : null,
    el('div', { className: 'row' }, me ? null : field('누구의 추정인가요', memberSelect), field('예상 시간', hours, 'field field--s')),
    field('근거 (선택)', reason),
    el('div', {}, button),
    error);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    act(button, error, async () => {
      await api(`/api/tasks/${task.id}/estimates`, {
        method: 'POST',
        body: { memberId: me ?? memberSelect.value, hours: hours.valueAsNumber, reason: reason.value.trim() || undefined },
      });
      if (!me) rememberMember(memberSelect.value);
      // 옆 사람이 내 값을 보지 못하게 바로 비운다 (refresh 로 다시 그려지기 전에도)
      hours.value = '';
      reason.value = '';
    });
  });
  return form;
}

// ---------- ① 제출 받는 중: 누가 냈는지만 ----------

function hiddenSlot(task, members, summary) {
  const done = summary.submittedIds;
  const notYet = members.filter((m) => !done.includes(m.id)).map((m) => m.id);
  return el('div', { className: 'slot stack' },
    el('div', { className: 'between' }, el('h3', {}, '크기 추정'),
      el('span', { className: 'badge' }, `${done.length} / ${members.length} 제출`)),
    el('p', { className: 'sub' }, done.length
      ? `${done.map((id) => nameOf(members, id)).join(', ')} 님이 제출했습니다. 값은 정원이 차고 등록된 전원이 낸 뒤 함께 공개됩니다.`
      : '아직 아무도 내지 않았습니다. 값은 정원이 차고 등록된 전원이 낸 뒤 함께 공개됩니다.'),
    estimateForm(task, members, { label: '추정 제출', primary: true, preferIds: notYet }));
}

// ---------- ② 공개: 값 · 근거 · 수정 기록 · 고치기 · 확정 ----------

const fmtTime = (iso) => {
  const t = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${t.getMonth() + 1}/${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
};

function historyRows(members, history) {
  return history.map((v, i) => {
    if (i === 0 || !v.by) return el('li', {}, `ver ${v.version} 처음 공개 · 중앙값 ${v.median}시간 · ${fmtTime(v.at)}`);
    const before = history[i - 1].values[v.by];
    const after = v.values[v.by];
    const change = before === after ? `${after}시간 (근거 수정)` : `${before ?? '–'} → ${after}시간`;
    return el('li', {}, `ver ${v.version} ${nameOf(members, v.by)} ${change} · 중앙값 ${v.median}시간 · ${fmtTime(v.at)}`);
  });
}

function historyList(members, history) {
  if (!history || history.length < 2) return null;
  return el('details', {},
    el('summary', {}, `수정 기록 ${history.length}`),
    el('ol', { className: 'stack sub' }, ...historyRows(members, history)));
}

// 팀원별 값 · 근거 (칩 + 이름 · 시간 · 근거)
function estList(members, summary) {
  return el('div', { className: 'est' }, ...summary.submittedIds.flatMap((id) => [
    who(members, id),
    el('strong', {}, `${summary.values[id]}시간`),
    el('span', { className: 'sub' }, summary.reasons[id] ?? '근거 없음'),
  ]));
}

function confirmForm(task, median) {
  const hours = el('input', { name: `${task.id}:confirm`, type: 'number', min: '0.5', step: 'any', required: true, defaultValue: String(median), inputMode: 'decimal' });
  const button = el('button', { className: 'btn btn--primary', type: 'submit' }, '크기 확정');
  const error = el('p', { className: 'msg-error', role: 'alert' });
  const form = el('form', { className: 'stack', noValidate: true },
    el('div', { className: 'row' }, field('확정 크기(시간)', hours, 'field field--s'), button),
    el('p', { className: 'sub' }, `중앙값인 ${median}시간을 미리 넣어 두었습니다. 이야기해 보고 바꿔도 됩니다.`),
    error);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // 빈칸은 null 로 나가는데, 서버는 null 을 "크기 미정으로 되돌리기"로 받아 아무 안내 없이 통과시킨다
    if (!Number.isFinite(hours.valueAsNumber)) {
      error.textContent = '작업 크기는 0보다 큰 숫자로 입력해 주세요.';
      return;
    }
    act(button, error, () => api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { hours: hours.valueAsNumber } }));
  });
  return form;
}

function revealedSlot(task, members, summary) {
  const notYet = members.filter((m) => !summary.submittedIds.includes(m.id)).map((m) => m.id);
  return el('div', { className: 'slot stack' },
    el('div', { className: 'between' }, el('h3', {}, '크기 추정'),
      summary.wideSpread ? el('span', { className: 'badge badge--over' }, '의견 차이 큼') : null),
    estList(members, summary),
    notYet.length ? el('p', { className: 'sub' }, `${notYet.map((id) => nameOf(members, id)).join(', ')} 님은 아직 내지 않았습니다.`) : null,
    historyList(members, summary.history),
    // 이미 낸 사람은 고치고(버전이 쌓인다), 공개 뒤 들어온 사람은 여기서 처음 낸다
    estimateForm(task, members, { label: (enteredMember(members) ? notYet.includes(enteredMember(members)) : notYet.length) ? '추정 제출' : '추정 고치기', primary: false, preferIds: notYet }),
    // 확정칸은 공개된 뒤에만 — 서버(C 의 PATCH, P4)도 공개 전 hours 를 400 으로 거절하고, 화면은 애초에 확정칸을 그리지 않는다
    confirmForm(task, summary.median));
}

// ---------- ③ 확정 뒤: 배지 + 접어 둔 추정 기록 ----------

function recordDetails(members, summary) {
  // 보드에서 크기를 바로 정한 작업처럼 추정이 공개된 적 없으면 보여 줄 기록이 없다
  if (!summary?.revealed) return null;
  const history = summary.history ?? [];
  return el('details', { className: 'slot' },
    el('summary', {}, '추정 기록 보기'),
    el('div', { className: 'stack' },
      estList(members, summary),
      el('p', { className: 'sub' }, `마지막 중앙값 ${summary.median}시간${summary.wideSpread ? ' · 의견 차이 큼' : ''}`),
      history.length >= 2 ? el('ol', { className: 'stack sub' }, ...historyRows(members, history)) : null));
}

// ---------- 전체 ----------

function card(task, tasks, members, summary, inGroup = false) {
  return el('article', { className: 'card stack' },
    ...cardHead(task, tasks, members, inGroup),
    task.hours != null ? recordDetails(members, summary)
      : summary?.revealed ? revealedSlot(task, members, summary) : hiddenSlot(task, members, summary ?? { submittedIds: [] }));
}

// 사람이 고친 칸 = 처음 채워 둔 값(defaultValue · defaultSelected)과 달라진 칸
const isEdited = (f) => (f.tagName === 'SELECT' ? !f.selectedOptions[0]?.defaultSelected : f.value !== f.defaultValue);

// 다시 그려도 다른 카드에 입력하던 값은 남긴다. 제출한 카드의 칸은 제출 직후 비웠으므로 되살아나지 않는다
function fill(...nodes) {
  const edited = [...slot.querySelectorAll('[name]')].filter(isEdited).map((f) => [f.name, f.value]);
  slot.replaceChildren(slot.querySelector('h2'), ...nodes);
  for (const [name, value] of edited) {
    const f = slot.querySelector(`[name="${CSS.escape(name)}"]`);
    // 고르던 팀원이 목록에서 사라졌으면 되살리지 않는다
    if (f && (f.tagName !== 'SELECT' || [...f.options].some((o) => o.value === value))) f.value = value;
  }
}

// 추정 현황은 'data' 뒤에 따로 받으므로, 먼저 보낸 요청이 늦게 와 최신 화면을 덮지 않게 마지막 것만 그린다 (보드 · 분배와 같게)
let drawSeq = 0;

if (slot) {
  document.addEventListener('data', async (e) => {
    const { members, tasks } = e.detail;
    const mine = ++drawSeq;
    if (!members.length) {
      fill(el('p', { className: 'sub' }, '팀원을 먼저 등록해 주세요. ', el('a', { href: 'board.html' }, '등록 · 진행 화면으로')));
      return;
    }
    if (!tasks.length) {
      fill(el('p', { className: 'sub' }, '등록된 작업이 없습니다. 위에서 큰 작업을 나누거나 등록 · 진행 화면에서 작업을 추가해 주세요.'));
      return;
    }
    let summaries;
    try {
      let config;
      [summaries, config] = await Promise.all([api('/api/estimates'), api('/api/config').catch(() => null)]);
      if (mine !== drawSeq) return;
      roomsEnabled = config?.roomsEnabled === true;
    } catch (error) {
      if (mine !== drawSeq) return;
      fill(el('p', { className: 'msg-error', role: 'alert' }, `추정 현황을 불러오지 못했습니다. ${messageOf(error)}`));
      return;
    }
    // 상위 작업(다른 작업이 parentId 로 가리키는 작업)은 세부 작업에서 추정하므로 목록에서 뺀다 — team/README "상위 작업은 세지 않습니다"
    const parentIds = new Set(tasks.map((t) => t.parentId).filter(Boolean));
    const own = tasks.filter((t) => !parentIds.has(t.id));
    const cardOf = (t, inGroup) => card(t, tasks, members, summaries[t.id], inGroup);

    // 한 칸의 작업을 큰 작업별로 묶는다. 세부 작업이 없는 작업은 혼자 카드 하나. 순서는 등록 순서
    // 묶음은 접을 수 있다 — 접으면 제목과 "세부 n개 · 확정 k / n" 만 남아 목록을 짧게 볼 수 있다
    // 같은 큰 작업이 두 칸에 나뉘어 있어도 칸마다 따로 접는다(11/24) — 그래서 기억하는 키는 '칸:큰 작업 id'
    function grouped(list, side) {
      const nodes = [];
      const seen = new Set();
      for (const t of list) {
        const parent = tasks.find((p) => p.id === t.parentId);
        if (!parent) { nodes.push(cardOf(t, false)); continue; }
        if (seen.has(parent.id)) continue;
        seen.add(parent.id);
        const all = own.filter((k) => k.parentId === parent.id);
        const key = `${side}:${parent.id}`;
        const toggleLabel = el('span', {
          className: 'group-toggle-label'
        });

        const box = el('details', {
          className: 'group',
          open: !collapsed.has(key)
        },
          el('summary', {},
            el('strong', {}, parent.title),
            toggleLabel,
            el('span', { className: 'badge group-count' },
              `세부 ${all.length}개 · 확정 ${all.filter((k) => k.hours != null).length} / ${all.length}`)
          ),
          el('div', { className: 'stack' },
            ...list.filter((k) => k.parentId === parent.id)
              .map((k) => cardOf(k, true)))
        );

        const updateToggleLabel = () => {
          toggleLabel.textContent = box.open
            ? '세부 작업 접기'
            : `세부 작업 보기 (${all.length}개)`;
        };

        updateToggleLabel();

        box.addEventListener('toggle', () => {
          updateToggleLabel();
          if (box.open) collapsed.delete(key);
          else collapsed.add(key);
          saveCollapsed();
        });
        nodes.push(box);
      }
      return nodes;
    }
    const column = (side, title, list, emptyText) => el('section', { className: 'stack', ariaLabel: title },
      el('div', { className: 'between' }, el('h3', {}, title), el('span', { className: 'badge' }, String(list.length))),
      ...(list.length ? grouped(list, side) : [el('p', { className: 'sub' }, emptyText)]));

    // 묶음이 있을 때만 "모두 접기 · 모두 보기"
    const setAll = (open) => slot.querySelectorAll('details.group').forEach((d) => { d.open = open; });
    const hasGroups = own.some((t) => tasks.some((p) => p.id === t.parentId));
    const toolbar = hasGroups ? el('div', { className: 'row' },
      el('button', { className: 'btn btn--quiet btn--s', type: 'button', onclick: () => setAll(false) }, '세부 작업 모두 접기'),
      el('button', { className: 'btn btn--quiet btn--s', type: 'button', onclick: () => setAll(true) }, '세부 작업 모두 보기')) : null;

    // 넓은 화면은 왼쪽 "추정 중" · 오른쪽 "크기 확정", 640px 이하는 위아래 (R6)
    // shortcut: 카드를 통째로 다시 그리고 입력값 · 접힌 묶음만 되살린다 — 커서 위치 · 펼친 수정 기록은 닫힌다. 불편하면 바뀐 카드만 갱신
    fill(...[toolbar, el('div', { className: 'split' },
      column('open', '추정 중', own.filter((t) => t.hours == null), '추정할 작업이 없습니다.'),
      column('sized', '크기 확정', own.filter((t) => t.hours != null), '아직 크기가 확정된 작업이 없습니다.'))].filter(Boolean));
  });
}

// ---------- #breakdown: 큰 작업 나누기 (기존 작업을 골라 AI 제안 → 골라서 그 아래에 등록) ----------
// 패널은 처음 한 번만 그린다 — 'data' 로 다시 그리면 고른 목록이 지워진다. 작업 목록(<select>)만 'data' 때 갱신

const breakdown = document.querySelector('#breakdown');
if (breakdown) {
  const badgeBox = el('span');
  const target = el('select');
  const splitButton = el('button', { className: 'btn btn--primary', type: 'submit' }, 'AI로 나누기');
  const targetNote = el('p', { className: 'sub' }); // 크기 · 담당이 정해진 작업을 골랐을 때 경고
  const splitError = el('p', { className: 'msg-error', role: 'alert' });
  const splitForm = el('form', { className: 'stack', noValidate: true },
    el('div', { className: 'row' }, field('나눌 작업', target), splitButton),
    targetNote, splitError);
  const emptyNote = el('p', { className: 'sub', hidden: true },
    '나눌 작업이 없습니다. 먼저 ', el('a', { href: 'board.html' }, '등록 · 진행 화면'), '에서 작업을 등록해 주세요.');

  const notice = el('p', { className: 'sub' });
  const list = el('div', { className: 'stack' });
  const addRow = el('button', { className: 'btn btn--quiet', type: 'button' }, '칸 추가');
  const registerButton = el('button', { className: 'btn btn--primary', type: 'button', disabled: true }, '고른 0개 등록');
  const registerError = el('p', { className: 'msg-error', role: 'alert' });
  const picks = el('div', { className: 'stack', hidden: true },
    notice, list, el('div', { className: 'between' }, addRow, registerButton), registerError);

  breakdown.replaceChildren(
    el('div', { className: 'between' }, breakdown.querySelector('h2'), badgeBox),
    emptyNote,
    splitForm,
    picks,
    el('p', { className: 'sub' }, '작업 제목만 AI에 보냅니다. 팀원 이름과 시간은 보내지 않습니다.'));

  let tasks = [];
  let members = [];
  // 세부 작업을 붙이는 중인 작업. 등록이 중간에 실패하면 이 작업 아래에 남은 것만 이어서 등록한다
  // (이미 등록된 것을 지우지 않고 남은 것만 이어서 한다). 새로 나누거나 등록을 마치면 잊는다
  let parentId = null;
  // 지금 보이는 제안 목록을 받은 작업. 등록은 선택칸 값이 아니라 이 작업 아래에 한다 — A 의 제안이 B 아래로 가지 않게
  let suggestedFor = null;
    let parentDone = false;
  // 나누는 중 · 등록하는 중(요청 사이 await)에는 선택 · 입력 · 나누기 · 등록을 모두 막는다 — 둘이 겹쳐 실행되지 않게
  let busy = false;

  // 나눌 수 있는 작업 = 세부 작업이 아니고, 이미 상위 작업도 아니고, 완료되지 않은 작업 (한 단계로만 나눈다)
  const candidates = () => {
    const parentIds = new Set(tasks.map((t) => t.parentId).filter(Boolean));
    return tasks.filter((t) => !t.parentId && !parentIds.has(t.id) && t.status !== 'DONE');
  };
  const selected = () => tasks.find((t) => t.id === target.value);

  function warnSelected() {
    const t = selected();
    const fixed = [t?.hours != null ? `크기 ${t.hours}시간` : null, t?.assigneeId ? `담당 ${nameOf(members, t.assigneeId)}` : null].filter(Boolean);
    targetNote.textContent = fixed.length
      ? `이미 정해진 작업입니다 (${fixed.join(' · ')}). 나누면 상위 작업이 되어 부담률 · 진행률에서 빠지고, 시간은 세부 작업에서 다시 추정합니다.`
      : '';
  }

  function renderTargets() {
    const open = candidates();
    // 이어서 등록하는 중이거나 제안을 받아 둔 작업은 목록 조건에서 빠져도(세부 작업이 생김 등) 남겨 둔다 — 선택칸이 몰래 바뀌지 않게
    const pin = parentId ?? suggestedFor;
    const keep = pin && !open.some((t) => t.id === pin) ? tasks.filter((t) => t.id === pin) : [];
    const options = [...keep, ...open];
    const was = target.value;
    target.replaceChildren(...options.map((t) => el('option', { value: t.id }, t.title)));
    if (options.some((t) => t.id === was)) target.value = was;
    emptyNote.hidden = options.length > 0;
    splitForm.hidden = options.length === 0;
    warnSelected();
  }
  target.addEventListener('change', () => {
    warnSelected();
    // 다른 작업을 고르면 앞 작업의 제안은 지운다 (이어서 등록하는 중에는 선택칸이 잠겨 있다)
    if (!picks.hidden && parentId === null) show(null, []);
  });
  document.addEventListener('data', (e) => {
    ({ tasks, members } = e.detail);

    const parent = tasks.find(
      (t) => t.id === (parentId ?? suggestedFor)
    );
    if (parent) parentDone = parent.status === 'DONE';

    renderTargets();
    updateCount();
  });

  const textOf = (r) => r.querySelector('input[type="text"]').value.trim();
  // 등록할 칸 = 아직 등록 안 됐고, 체크했고, 제목이 비어 있지 않은 칸
  const pendingRows = () => [...list.children]
    .filter((r) => !r.dataset.done && r.querySelector('input[type="checkbox"]').checked && textOf(r));
  const updateCount = () => {
    const n = pendingRows().length;

    registerButton.textContent = parentDone
      ? '완료 해제 후 등록'
      : parentId ? `남은 ${n}개 등록` : `고른 ${n}개 등록`;

    registerButton.disabled = busy || parentDone || n === 0;
  };
  const setBusy = (on) => {
    busy = on;
    for (const c of [splitButton, addRow]) c.disabled = on;
    // 이어서 등록하는 중에는 붙일 작업을 바꾸지 못하게 한다
    target.disabled = on || parentId !== null;
    // 이미 등록된 줄은 계속 잠가 둔다
    for (const r of list.children) if (!r.dataset.done) r.querySelectorAll('input').forEach((i) => { i.disabled = on; });
    updateCount();
  };
  // 한 줄 = 고르기 체크박스 + 고칠 수 있는 제목
  const row = (value = '') => el('div', { className: 'row' },
    el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: true, ariaLabel: '이 세부 작업 등록' })),
    el('label', { className: 'field' }, el('input', { type: 'text', value, maxLength: 100, ariaLabel: '세부 작업 제목', placeholder: '예: 대본 작성' })));
  list.addEventListener('input', updateCount);
  list.addEventListener('change', updateCount);
  addRow.addEventListener('click', () => {
    list.append(row());
    updateCount();
    list.lastChild.querySelector('input[type="text"]').focus();
  });

  // 노랑은 AI 가 실제로 제안했을 때만 — 처음 · 실패 · 등록 뒤에는 일반 패널
  function show(source, subtasks, forId = null) {
    parentId = null;
    suggestedFor = source ? forId : null;
    parentDone = false;
    target.disabled = false;
    breakdown.classList.toggle('panel--ai', source === 'ai');
    badgeBox.replaceChildren(source === 'ai' ? el('span', { className: 'badge badge--ai' }, 'AI 제안')
      : source === 'fallback' ? el('span', { className: 'badge' }, '직접 입력') : '');
    notice.textContent = source === 'ai' ? '등록할 세부 작업을 고르고, 필요하면 제목을 고쳐 주세요.'
      : 'AI 제안을 불러오지 못했습니다. 세부 작업을 직접 적어 주세요.';
    list.replaceChildren(...(source === 'ai' ? subtasks : ['', '', '']).map((t) => row(t)));
    picks.hidden = !source;
    // 진한 파란 버튼은 구역에 하나 — 목록이 열리면 등록 버튼이 주 행동
    splitButton.className = source ? 'btn' : 'btn btn--primary';
    updateCount();
  }

  splitForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !selected()) return; // 엔터로 제출해도 나누는 중 · 등록 중에는 다시 나누지 않는다
    const forTask = selected(); // 요청을 보낼 때의 작업 — 응답이 오면 이 작업 아래에 붙인다
    setBusy(true);
    splitButton.textContent = '나누는 중…';
    splitError.textContent = '';
    registerError.textContent = '';
    try {
      const { subtasks, source } = await api('/api/breakdown', { method: 'POST', body: { title: forTask.title } });
      show(source, subtasks, forTask.id);
    } catch (error) {
      splitError.textContent = messageOf(error); // AI 실패는 서버가 200 + fallback 으로 돌려준다
    } finally {
      splitButton.textContent = 'AI로 나누기';
      setBusy(false);
    }
  });

  // 고른 작업 아래에 세부 작업을 하나씩 등록한다 — 새 상위 작업은 만들지 않는다
  registerButton.addEventListener('click', async () => {
    if (busy || parentDone || !(parentId || suggestedFor)) return;    parentId ??= suggestedFor;
    const rows = pendingRows();
    setBusy(true);
    registerError.textContent = '';
    let done = 0;
    try {
      for (const r of rows) {
        await api('/api/tasks', { method: 'POST', body: { title: textOf(r), parentId } });
        // 등록된 줄은 잠가서 다시 보내지 않는다
        r.dataset.done = '1';
        r.querySelectorAll('input').forEach((i) => { i.disabled = true; });
        done += 1;
      }
      show(null, []);
    } catch (error) {
      if (error.code === 'PARENT_TASK_DONE') {
        parentDone = true;

        // 아직 등록된 것이 없으면 다른 작업을 고를 수도 있게 한다.
        if (done === 0) parentId = null;

        registerError.textContent = messageOf(error);
      } else {
        registerError.textContent =
          `${messageOf(error)} 세부 작업 ${done}개까지 등록했습니다. ` +
          '다시 누르면 남은 것만 같은 작업 아래에 등록합니다.';
      }
    }
    // 일부만 등록됐어도 아래 크기 추정 목록과 위 작업 목록에 바로 반영
    await refresh().catch(() => {});
    setBusy(false);
  });
}
