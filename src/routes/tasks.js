import { Router } from 'express';
import { loadRoom, saveRoom, newId } from '../lib/store.js';
import { validateNewTask, validateTaskPatch } from '../lib/validate.js';
import { nextCompletedAt, withDescendants } from '../lib/progress.js';

// 원본 추정값이 응답에 새면 블라인드 추정이 깨진다. 작업을 돌려줄 때는 항상 이걸 거친다.
const publicTask = ({ estimates, estimateHistory, ...task }) => task;

// 방 코드(req.roomCode)는 공용 미들웨어가 정한다. 테스트는 메모리 데이터를 넘긴다
export function createTasksRouter(loadDb = loadRoom, saveDb = saveRoom) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(loadDb(req.roomCode).tasks.map(publicTask));
  });

  router.post('/', (req, res) => {
    const db = loadDb(req.roomCode);
    const v = validateNewTask(req.body, { taskIds: db.tasks.map((t) => t.id) });
    if (!v.ok) return res.status(400).json({ error: v.error });

    // 제안을 받는 동안 다른 참여자가 완료했을 수도 있으므로 저장 직전에 검사한다.
    const parent = db.tasks.find((t) => t.id === v.value.parentId);
    if (parent?.status === 'DONE') {
      return res.status(400).json({
        code: 'PARENT_TASK_DONE',
        error: '완료된 작업은 나눌 수 없습니다. 완료를 해제한 뒤 다시 시도해 주세요.'
      });
    }

    const task = {
      id: newId(), parentId: null, status: 'TODO', assigneeId: null, dueDate: null, hours: null,
      ...v.value, estimates: {}, createdAt: new Date().toISOString(), completedAt: null,
    };
    db.tasks.push(task);
    saveDb(req.roomCode, db);
    res.status(201).json(publicTask(task));
  });

  router.patch('/:id', (req, res) => {
    const db = loadDb(req.roomCode);
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
    const v = validateTaskPatch(req.body, { memberIds: db.members.map((m) => m.id), revealed: Boolean(task.estimatesRevealed) });
    if (!v.ok) return res.status(400).json({ error: v.error });
    // 주차별 수행률 · 지난주 요약용
    task.completedAt = nextCompletedAt(task.status, v.value.status, task.completedAt, new Date().toISOString());
    Object.assign(task, v.value);
    saveDb(req.roomCode, db);
    res.json(publicTask(task));
  });

  // 상위 작업을 지우면 세부 작업도 함께 지운다. 남겨 두면 parentId 가 없는 작업을 가리킨다
  router.delete('/:id', (req, res) => {
    const db = loadDb(req.roomCode);
    if (!db.tasks.some((t) => t.id === req.params.id)) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
    const ids = withDescendants(req.params.id, db.tasks);
    db.tasks = db.tasks.filter((t) => !ids.has(t.id));
    saveDb(req.roomCode, db);
    res.json({ deleted: [...ids] });
  });

  return router;
}

export default createTasksRouter();
