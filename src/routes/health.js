import { Router } from 'express';
import { checkReadable } from '../lib/store.js';

export function createHealthRouter(check = checkReadable) {
  const router = Router();

  router.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      check();
      return res.json({ status: 'ok' });
    } catch {
      // 공개 응답에는 저장 경로·오류 스택·팀 데이터를 넣지 않는다.
      return res.status(503).json({ status: 'unavailable' });
    }
  });

  return router;
}

export default createHealthRouter();
