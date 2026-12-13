// C 우희태 — #task-form · #tasks · #members · #progress (board.html, 홈의 #progress)
// 페이지마다 있는 자리만 그린다. 서버에서 온 글자는 전부 textContent 로만 넣는다.
import { api, refresh, roomsEnabled, savedRoom } from './api.js';
import { createPatchQueue } from './save-queue.js';

// 같은 작업·팀원에 대한 변경은 사용자가 요청한 순서대로 저장한다.
const patchInOrder = createPatchQueue((path, body) =>
  api(path, { method: 'PATCH', body })
);

// 폼은 noValidate — 브라우저 기본 경고 대신 서버의 안내 문장을 폼 아래에 띄운다
const $ = (s) => document.querySelector(s);
const STATUS = { TODO: '할 일', DOING: '진행 중', DONE: '완료' };
const taskSearch = $('#task-search');
const taskSearchStatus = $('#task-search-status');
let boardLoaded = false;

const normalizeSearch = (value) => String(value ?? '')
  .normalize('NFC').trim().toLocaleLowerCase('ko-KR');

taskSearch?.addEventListener('input', applyTaskSearch);
// 보드 칸(할 일 · 진행 중 · 완료)마다 따로 접는다 — 다시 그리거나 새로고침해도 접힌 채로(sizing.js 의 묶음 접기와 같은 방식)
const FOLDED = 'board:folded';
const folded = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(FOLDED) ?? '[]')); } catch { return new Set(); }
})();

// el('p', { className: 'sub' }, '글자', 다른요소) — 문자열 자식은 글자로만 들어간다
function el(tag, { dataset, ...props } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  Object.assign(node.dataset, dataset); // dataset 은 읽기 전용이라 따로 넣는다
  node.append(...children.filter((c) => c != null));
  return node;
}

function field(label, input, className = 'field') {
  return el('label', { className }, label, input);
}

// 화면이 다시 그려져도 data-focus가 같으면 같은 입력칸으로 취급한다.
const latestActions = new Map();
const saveControls = new Map();

function bindSaveControl(control, errorBox, field, value) {
  const key = control.dataset.focus;
  const state = saveControls.get(key) ?? { error: '' };

  Object.assign(state, {
    control, errorBox, field, value: String(value ?? '')
  });
  saveControls.set(key, state);

  if (state.error) errorBox.textContent = state.error;
}

function showSaveError(key, fallback, message) {
  const state = saveControls.get(key);
  const box = state?.errorBox ?? fallback;

  // 상태와 담당자는 오류 영역을 함께 쓰므로 마지막 안내 하나만 남긴다.
  for (const item of saveControls.values()) {
    if (item.errorBox === box) item.error = '';
  }
  if (state) state.error = message;

  if (box.isConnected === false) {
    const appError = $('#app-error');
    if (message && appError) appError.textContent = message;
    return;
  }

  box.textContent = message;
}

// 실패하면 현재 화면의 입력칸과 오류 영역을 갱신한다.
// 같은 입력에 더 최근 요청이 있으면 이전 실패는 반영하지 않는다.
async function act(button, errorBox, fn, undo) {
  const key = button.dataset?.focus ?? button;
  const action = {};
  latestActions.set(key, action);

  // 선택칸·입력칸은 잠그지 않아 키보드 포커스를 유지한다.
  const lock = button.tagName === 'BUTTON';
  if (lock) button.disabled = true;

  showSaveError(key, errorBox, '');
  let saved = false;

  try {
    const result = await fn();
    saved = true;

    // refresh가 실패해도 서버가 마지막으로 저장한 값은 기억한다.
    const state = saveControls.get(key);
    if (state && result && Object.hasOwn(result, state.field)) {
      state.value = String(result[state.field] ?? '');
    }

    await refresh();
  } catch (error) {
    if (latestActions.get(key) !== action) return;

    const state = saveControls.get(key);
    if (!saved) {
      if (state) state.control.value = state.value;
      else undo?.();
    }

    showSaveError(key, errorBox, error.message);
  } finally {
    if (latestActions.get(key) === action) {
      latestActions.delete(key);
      if (lock) button.disabled = false;
    }
  }
}

function avatar(members, id) {
  const i = members.findIndex((m) => m.id === id);
  const n = (i % 6) + 1;
  return el('span', { className: n === 1 ? 'avatar' : `avatar avatar--${n}`, ariaHidden: 'true' }, members[i].name.slice(0, 1));
}

// 서버 progress.js 의 daysLeft 와 같은 방식(날짜 단위)
function daysLeft(dueDate) {
  if (!dueDate) return null;
  const today = new Date().toLocaleDateString('sv-SE'); // 로컬 날짜 'YYYY-MM-DD'
  const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((utc(dueDate) - utc(today)) / 86_400_000);
}

function meter(label, valueText, percent, className = 'meter') {
  return el('div', { className },
    el('div', { className: 'between' }, label, el('strong', {}, valueText)),
    el('div', { className: 'bar bar--100', role: 'img', ariaLabel: `${valueText}` },
      el('span', { className: 'bar-now', style: `--v:${percent}` })));
}

// ---------- 폼: 처음 한 번만 그린다 (다시 그리면 입력하던 값이 지워진다) ----------

const memberSlot = $('#members');
let memberList;
if (memberSlot) {
  memberList = el('div', { className: 'stack' });
  const name = el('input', { required: true, maxLength: 20 });
  const hours = el('input', { type: 'number', min: 0, step: 0.5, required: true });
  const button = el('button', { className: 'btn', type: 'submit' }, '팀원 등록');
  const error = el('p', { className: 'msg-error', role: 'alert' });
  const form = el('form', { className: 'stack slot', noValidate: true },
    el('div', { className: 'row' }, field('이름', name), field('이번 주 가능한 시간(시간)', hours, 'field field--s'), button),
    error,
    el('p', { className: 'sub' }, '이름과 가능한 시간만 받습니다. 학번 · 연락처는 적지 마세요. 이 페이지는 공개됩니다.'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    act(button, error, async () => {
      await api('/api/members', { method: 'POST', body: { name: name.value, availableHours: hours.valueAsNumber } });
      form.reset();
    });
  });
  memberSlot.append(memberList, form);
  // 입장 코드가 켜지면 팀원은 입장 화면으로만 들어온다. 켜졌는지 모르는 동안(확인 중 · 실패)은 숨겨 둔다
  form.hidden = true;
  roomsEnabled().then((on) => { form.hidden = on; }, () => {});
}

const taskFormSlot = $('#task-form');
if (taskFormSlot) {
  const title = el('input', { required: true, maxLength: 100, placeholder: '예: 발표 자료 제작' });
  const due = el('input', { type: 'date' });
  const button = el('button', { className: 'btn btn--primary', type: 'submit' }, '작업 등록');
  const error = el('p', { className: 'msg-error', role: 'alert' });
  const form = el('form', { className: 'stack', noValidate: true },
    el('div', { className: 'row' }, field('작업 제목', title), field('마감일 (선택)', due), button), error);
  title.parentElement.style.flexGrow = 3;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    act(button, error, async () => {
      await api('/api/tasks', { method: 'POST', body: { title: title.value, dueDate: due.value || null } });
      form.reset();
    });
  });
  taskFormSlot.append(form);
}

// 팀원 · 작업 · 진행 자리마다 제목 아래 내용만 갈아 끼운다
function fill(slot, ...nodes) {
  slot.replaceChildren(slot.querySelector('h2'), ...nodes);
}

// ---------- 'data' 이벤트마다 다시 그린다 ----------

function drawMembers(members, tasks) {
  if (members.length === 0) {
    memberList.replaceChildren(el('p', { className: 'sub' }, '아직 팀원이 없습니다. 아래에서 첫 팀원을 등록하세요.'));
    return;
  }
  memberList.replaceChildren(...members.map((m) => {
    const hours = el('input', { type: 'number', min: 0, step: 0.5, defaultValue: m.availableHours, dataset: { focus: `hours-${m.id}` }, ariaLabel: `${m.name} 이번 주 가능한 시간(시간)` });
    const error = el('p', { className: 'msg-error', role: 'alert' });

    bindSaveControl(hours, error, 'availableHours', m.availableHours);
    hours.addEventListener('change', () =>
      act(
        hours,
        error,
        () => patchInOrder(`/api/members/${m.id}`, {
          availableHours: hours.valueAsNumber
        }),
        () => { hours.value = m.availableHours; }
      ));
    const remove = el('button', { className: 'btn btn--quiet btn--s', type: 'button', dataset: { focus: `remove-${m.id}` }, ariaLabel: `${m.name} 삭제` }, '삭제');
    remove.addEventListener('click', () => {
      const mine = tasks.filter((t) => t.assigneeId === m.id).length;
      const note = (mine > 0 ? `\n맡은 작업 ${mine}개는 담당 미정이 됩니다.` : '')
        + '\n낸 추정은 남지만 공개 · 중앙값 계산에서는 빠집니다.';
      if (!confirm(`'${m.name}' 팀원을 삭제할까요? 되돌릴 수 없습니다.${note}`)) return;
      act(remove, error, () => api(`/api/members/${m.id}`, { method: 'DELETE' }));
    });
    // 입장하면 가능한 시간이 0 으로 시작하므로, 내 줄에 먼저 넣으라고 알린다 (켜져 있을 때만)
    const hint = el('p', { className: 'sub', hidden: true }, '이번 주 가능한 시간을 먼저 넣어 주세요. 부담률 · 추천 계산에 쓰입니다.');
    if (m.id === savedRoom()?.memberId && m.availableHours === 0) roomsEnabled().then((on) => { hint.hidden = !on; }, () => {});
    return el('div', { className: 'stack' },
      el('div', { className: 'between' },
        el('span', { className: 'who' }, avatar(members, m.id), m.name),
        el('div', { className: 'row' }, field('이번 주 시간', hours, 'field field--s'), remove)),
      hint,
      error);
  }));
}

function taskCard(task, members, tasks) {
  const error = el('p', { className: 'msg-error', role: 'alert' });
  // 저장에 실패하면 선택칸을 서버에 있는 값으로 되돌린다
  const patch = (control, body, was) =>
    act(
      control,
      error,
      () => patchInOrder(`/api/tasks/${task.id}`, body),
      () => { control.value = was; }
    );

  const status = el('select', { className: 'status', dataset: { focus: `status-${task.id}` }, ariaLabel: `${task.title} 상태` },
    ...Object.entries(STATUS).map(([value, label]) => el('option', { value, selected: task.status === value }, label)));

  bindSaveControl(status, error, 'status', task.status);

  status.addEventListener('change', () => patch(status, { status: status.value }, task.status));

  const assignee = el('select', { dataset: { focus: `assignee-${task.id}` } },
    el('option', { value: '' }, '미정'),
    ...members.map((m) => el('option', { value: m.id, selected: task.assigneeId === m.id }, m.name)));

  bindSaveControl(assignee, error, 'assigneeId', task.assigneeId);

  assignee.addEventListener('change', () => patch(assignee, { assigneeId: assignee.value || null }, task.assigneeId ?? ''));

  const d = daysLeft(task.dueDate);
  const owner = members.find((m) => m.id === task.assigneeId);
  const parent = tasks.find((t) => t.id === task.parentId);
  const kids = tasks.filter((t) => t.parentId === task.id);
  const kidsDone = kids.filter((t) => t.status === 'DONE').length;
  const kidsPercent = (kidsDone / kids.length) * 100;
  const badges = el('div', { className: 'badges' },
    d === null || task.status === 'DONE' ? null
      : d < 0 ? el('span', { className: 'badge badge--over' }, `지남 ${-d}일`)
      : el('span', { className: 'badge' }, d === 0 ? 'D-day' : `D-${d}`),
    // 크기는 작업 정의 화면의 블라인드 추정으로만 정한다. 여기서 넣으면 전원 제출 전에 확정돼 버림
    task.hours === null ? el('span', { className: 'badge badge--todo' }, '크기 미정')
      : el('span', { className: 'badge badge--team' }, `${task.hours}시간 확정`),
    owner ? el('span', { className: 'badge badge--team' }, `담당 ${owner.name}`)
      : el('span', { className: 'badge badge--todo' }, '담당 미정'));

  const remove = el('button', { className: 'btn btn--quiet btn--s', type: 'button', dataset: { focus: `remove-${task.id}` }, ariaLabel: `${task.title} 삭제` }, '삭제');
  remove.addEventListener('click', () => {
    // 서버 withDescendants 와 같은 범위 — 세부 작업의 세부 작업까지 센다
    const ids = new Set([task.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const t of tasks) if (ids.has(t.parentId) && !ids.has(t.id)) { ids.add(t.id); grew = true; }
    }
    const children = ids.size - 1;
    // 마지막 세부 작업을 지우면 상위 작업이 일반 작업으로 돌아가 진행률 · 부담률에 다시 들어간다
    const parent = tasks.find((t) => t.id === task.parentId);
    const lastChild = parent && !tasks.some((t) => t.parentId === parent.id && !ids.has(t.id));
    const note = (children > 0 ? `\n세부 작업 ${children}개도 함께 삭제됩니다.` : '')
      + (lastChild ? `\n'${parent.title}'은(는) 일반 작업으로 돌아가 진행률 · 부담률에 다시 들어갑니다.` : '');
    if (!confirm(`'${task.title}' 작업을 삭제할까요? 되돌릴 수 없습니다.${note}`)) return;
    act(remove, error, () => api(`/api/tasks/${task.id}`, { method: 'DELETE' }));
  });

  // 보드는 상태별 칸이라 세부 작업이 흩어진다. 묶지 않고 큰 작업엔 진행 막대, 세부 작업엔 큰 작업 이름으로 잇는다 (DESIGN "보드 카드만 다른 점")
  return el('article', {
    className: parent ? 'card card--sub stack' : 'card stack',
    dataset: { taskTitle: task.title }
  },
    parent ? el('p', { className: 'badge badge--parent', title: parent.title }, parent.title, el('span', { className: 'sr-only' }, '의 세부 작업')) : null,
    el('div', { className: 'between' }, el('h3', {}, task.title), status),
    kids.length ? meter(`세부 작업 ${kids.length}개 · 완료 ${kidsDone}개`, `${Math.round(kidsPercent)}%`, kidsPercent, 'meter meter--s') : null,
    badges,
    el('div', { className: 'slot stack' },
      el('div', { className: 'between' }, field('담당자', assignee), remove),
      error));
}

function drawTasks(slot, members, tasks) {
  if (tasks.length === 0) {
    fill(
      slot,
      el('p', { className: 'sub' },
        '아직 작업이 없습니다. 위에서 첫 작업을 등록하세요.')
    );
    return;
  }

  fill(slot, el('div', { className: 'board' },
    ...Object.entries(STATUS).map(([key, label]) => {
      const list = tasks.filter((t) => t.status === key);
      const toggle = el('span', { className: 'group-toggle-label' });

      const column = el('details', {
        className: 'group',
        open: !folded.has(key),
        dataset: { status: key }
      },
        el('summary', {},
          el('h3', {}, label),
          el('span', {
            className: 'badge',
            dataset: { taskCount: key }
          }, String(list.length)),
          toggle
        ),
        el('div', { className: 'stack' },
          ...list.map((t) => taskCard(t, members, tasks)))
      );

      const update = () => {
        toggle.textContent = column.open ? '접기' : '펼치기';
      };

      update();

      column.addEventListener('toggle', () => {
        update();

        // 검색용 펼치기는 기존 접기 설정에 저장하지 않는다.
        if (
          !column.isConnected ||
          normalizeSearch(taskSearch?.value)
        ) {
          return;
        }

        if (column.open) folded.delete(key);
        else folded.add(key);

        try {
          localStorage.setItem(FOLDED, JSON.stringify([...folded]));
        } catch {
          // 저장하지 못하면 새로고침할 때 다시 펼쳐진다.
        }
      });

      return column;
    })
  ));
}

// 카드를 숨기기만 하므로 원래 작업 목록·부모 관계·진행률 계산은 유지한다.
function applyTaskSearch() {
  const slot = $('#tasks');
  if (!slot || !boardLoaded) return;

  const query = normalizeSearch(taskSearch?.value);
  const terms = query.split(/\s+/).filter(Boolean);
  const cards = [
    ...slot.querySelectorAll('article[data-task-title]')
  ];

  let matched = 0;

  for (const card of cards) {
    const title = normalizeSearch(card.dataset.taskTitle);
    const visible = terms.every((term) => title.includes(term));

    card.hidden = !visible;
    if (visible) matched += 1;
  }

  for (const column of slot.querySelectorAll('details.group[data-status]')) {
    const visible = [
      ...column.querySelectorAll('article[data-task-title]')
    ].filter((card) => !card.hidden).length;

    column.querySelector('[data-task-count]').textContent =
      String(visible);

    column.open = query
      ? visible > 0
      : !folded.has(column.dataset.status);

    column.querySelector('.group-toggle-label').textContent =
      column.open ? '접기' : '펼치기';
  }

  if (taskSearchStatus) {
    taskSearchStatus.textContent = query
      ? `검색 결과 ${matched}개 / 전체 ${cards.length}개` +
        (matched === 0 ? ' — 일치하는 작업이 없습니다.' : '')
      : `전체 작업 ${cards.length}개`;
  }
}

// '2026-11-16' → '11/16 ~ 11/22', 오늘이 그 주면 ' (이번 주)' 를 붙인다
function weekLabel(weekStart) {
  const md = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  const thisWeek = daysLeft(weekStart) <= 0 && daysLeft(weekStart) > -7;
  return `${md(start)} ~ ${md(end)}${thisWeek ? ' (이번 주)' : ''}`;
}

async function drawWeekly(tasks) {
  try {
    const { weeks } = await api('/api/weekly');
    if (weeks.length > 0) {
      return weeks.map((w) => meter(weekLabel(w.weekStart), `${w.rate}% · ${w.done}건 / ${w.total}건`, w.rate));
    }
    // 서버는 이번 주까지만 센다. 마감일이 전부 다음 주 이후면 마감일은 있어도 목록이 비어 있다
    return [el('p', { className: 'sub' }, tasks.some((t) => t.dueDate)
      ? '이번 주까지 표시할 주차별 기록이 없습니다.'
      : '아직 마감일이 있는 작업이 없습니다. 작업에 마감일을 넣으면 주별로 보입니다.')];
  } catch (error) {
    return [el('p', { className: 'msg-error', role: 'alert' }, `주차별 수행률을 불러오지 못했습니다. ${error.message}`)];
  }
}

// 시간은 소수 첫째 자리까지 — 0.1 + 0.2 같은 합이 0.30000000000000004 로 찍히지 않게
const round1 = (n) => Math.round(n * 10) / 10;

// 담당을 정하면 바로 바뀌도록 서버를 거치지 않고 작업 목록에서 센다. 크기 미정 작업은 0시간
function assignedHours(members, counted) {
  if (members.length === 0) return [el('p', { className: 'sub' }, '아직 팀원이 없습니다.')];
  const sum = (list) => round1(list.reduce((s, t) => s + (t.hours ?? 0), 0));
  return members.map((m) => {
    const mine = counted.filter((t) => t.assigneeId === m.id);
    return el('div', { className: 'between' },
      el('span', { className: 'who' }, avatar(members, m.id), m.name),
      el('span', {}, `맡은 ${sum(mine)}시간 (완료 ${sum(mine.filter((t) => t.status === 'DONE'))}시간)`));
  });
}

async function drawProgress(slot, members, tasks, isLatest) {
  // 서버 progress.js 와 같은 기준: 다른 작업이 parentId 로 가리키는 상위 작업은 세지 않는다
  const parentIds = new Set(tasks.map((t) => t.parentId).filter(Boolean));
  const counted = tasks.filter((t) => !parentIds.has(t.id));
  // 주차별 조회가 실패해도 진행률 · 완료 작업 비중은 보이게 따로 받는다
  const [p, weekly] = await Promise.all([api('/api/progress'), drawWeekly(counted)]);
  if (!isLatest()) return;
  const done = counted.filter((t) => t.status === 'DONE').length;
  // 시간 비중 옆에 완료 건수를 붙인다 — 크기를 안 정하고 끝낸 작업은 비중엔 빠지지만 건수로는 보이게
  const shareText = (m) => (p.doneHoursTotal === 0 ? '확정 시간 없음' : `${m.doneShare}% · ${round1(m.doneHours)}시간 / ${round1(p.doneHoursTotal)}시간`)
    + ` · 완료 ${m.doneCount}건` + (m.doneUnsized > 0 ? ` (크기 미정 ${m.doneUnsized}건)` : '');
  const shares = done === 0
    ? [el('p', { className: 'sub' }, '아직 완료된 작업이 없습니다.')]
    : [...p.members, ...(p.unassigned.doneCount > 0 ? [{ name: '담당 미정', ...p.unassigned }] : [])]
      .map((m) => meter(m.name, shareText(m), m.doneShare));
  // A 의 지난주 요약 자리. 다시 그려도 A 가 채운 내용이 지워지지 않게 같은 노드를 다시 붙인다
  const summary = slot.querySelector('#weekly-summary') ?? el('div', { id: 'weekly-summary' });
  fill(slot,
    meter('전체 진행률', `${p.progress}% · ${done}건 / ${counted.length}건`, p.progress),
    el('h3', { className: 'slot' }, '팀원별 맡은 시간'),
    ...assignedHours(members, counted),
    el('h3', { className: 'slot' }, '완료 작업 비중'),
    ...shares,
    el('p', { className: 'sub' }, '비중은 완료한 작업의 확정 예상 시간 기준입니다. 크기를 정하지 않고 끝낸 작업은 비중에서 빠지고 건수로만 셉니다. 실제 걸린 시간과 다를 수 있습니다.'),
    el('h3', { className: 'slot' }, '주차별 수행률'),
    summary,
    ...weekly,
    el('p', { className: 'sub' }, '그 주에 마감인 작업 중 완료한 비율입니다.'));
}

// 진행 현황은 'data' 뒤에 따로 API 를 기다리므로, 먼저 시작한 요청이 늦게 끝나 최신 화면을 덮지 않게 마지막 것만 그린다
let progressSeq = 0;

// 다시 그리면 카드 · 팀원 줄이 새로 만들어져 키보드 위치가 맨 위로 가고 입력 중인 값이 서버 값으로 바뀐다.
// 그러면 "1" 까지 쳤을 때 갱신돼 "10" 뒤에 "2" 가 붙어 102 가 저장될 수 있다 — 지금 칸과 친 값을 기억했다가 돌려놓는다 (#69 리뷰)
function keepFocus(draw) {
  const active = document.activeElement;
  const key = active?.dataset?.focus;
  // 사용자가 고친 값(서버 값과 다름)만 되돌린다 — 포커스만 둔 칸이 다른 사람이 바꾼 값을 덮지 않게 (#75)
  const typed = active?.tagName === 'INPUT' && active.value !== active.defaultValue ? active.value : null;
  draw();
  const next = key && document.querySelector(`[data-focus="${key}"]`);
  if (!next) return;
  next.focus();
  // 숫자 칸은 focus() 만 하면 글자 앞에 커서가 서서 이어 친 숫자가 앞에 붙는다(1 → 51) — 값을 다시 넣어 커서를 끝으로 보낸다
  if (next.tagName === 'INPUT') {
    const v = typed ?? next.value;
    next.value = '';
    next.value = v;
  }
  if (typed !== null && next.value === typed && typed !== next.defaultValue) {
    // 돌려놓은 값은 사용자가 친 것이라 칸을 떠날 때 저장돼야 한다 — 브라우저에 따라 change 가 안 올 수 있어, 안 왔을 때만 직접 보낸다.
    // 다시 그려져 칸이 빠지며 생긴 blur 는 건너뛴다 (크롬은 이때 이미 change 로 저장한다)
    let changed = false;
    next.addEventListener('change', () => { changed = true; }, { once: true });
    next.addEventListener('blur', () => setTimeout(() => {
      if (!changed && next.isConnected && next.value === typed) next.dispatchEvent(new Event('change'));
    }), { once: true });
  }
}

document.addEventListener('data', async (e) => {
  const { members, tasks } = e.detail;

  keepFocus(() => {
    if (memberList) drawMembers(members, tasks);

    if ($('#tasks')) {
      drawTasks($('#tasks'), members, tasks);
      boardLoaded = true;
      applyTaskSearch();
    }
  });

  // 삭제된 작업·팀원의 입력칸은 더 이상 보관하지 않는다.
  for (const [key, state] of saveControls) {
    if (state.control.isConnected === false) saveControls.delete(key);
  }

  if ($('#progress')) {
    const mine = ++progressSeq;
    const isLatest = () => mine === progressSeq;

    await drawProgress(
      $('#progress'),
      members,
      tasks,
      isLatest
    ).catch((error) => {
      if (isLatest()) {
        fill(
          $('#progress'),
          el('p', {
            className: 'msg-error',
            role: 'alert'
          }, error.message)
        );
      }
    });
  }
});
