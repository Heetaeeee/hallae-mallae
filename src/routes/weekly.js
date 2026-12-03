import { Router } from 'express';
import { loadRoom } from '../lib/store.js';
import { weeklyRates } from '../lib/progress.js';

const router = Router();

router.get('/', (req, res) => {
  // 한국 날짜 'YYYY-MM-DD' — 서버 시간대(TZ)와 관계없이 체험 방 날짜(demo.js)와 같은 기준
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  res.json({ weeks: weeklyRates(loadRoom(req.roomCode).tasks, today) });
});

export default router;
