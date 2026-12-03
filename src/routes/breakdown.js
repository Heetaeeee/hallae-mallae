import { Router } from 'express';

import { askLlm } from '../lib/llm.js';
import { parseSubtasks } from '../lib/breakdown.js';

// LLM 에는 작업 제목만 보낸다. 팀원 이름 · 시간 · 다른 작업은 보내지 않는다.
// 숫자(시간 · 담당 · 날짜)는 AI 를 거치지 않도록 제목만 달라고 하고, 돌아온 것도 parseSubtasks 로 다시 거른다.
const prompt = (title) => `너는 대학생 팀 프로젝트의 작업을 나누는 도우미다.
아래 작업을 3~6개의 세부 작업으로 나눠라.
- 세부 작업의 제목만 쓴다. 각 제목은 20자 이내의 명사형.
- 예상 시간, 담당자, 날짜, 설명은 쓰지 않는다.
- JSON 문자열 배열만 출력한다. 다른 말은 쓰지 않는다.

작업: ${title}`;

// 응답을 문자열 배열로 받도록 형식을 지정한다 (그래도 parseSubtasks 가 마지막 검사를 한다)
const asTitleArray = {
  responseMimeType: 'application/json',
  responseJsonSchema: { type: 'array', items: { type: 'string' } },
};

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

// 누구나 부를 수 있는 API 라 팀의 AI 사용 한도가 바닥나지 않게 서버 전체 호출 수를 막는다
// shortcut: 서버 전체 기준이라 한 사람이 몰아 부르면 다른 팀도 그동안 직접 입력으로 넘어간다. nginx 뒤라 IP 로 나누려면 trust proxy 설정부터
export function callLimiter({ perMinute = 10, perDay = 300, now = Date.now } = {}) {
  const calls = [];
  return () => {
    const t = now();
    while (calls.length && t - calls[0] >= DAY) calls.shift();
    const lastMinute = calls.filter((at) => t - at < MINUTE).length;
    if (lastMinute >= perMinute || calls.length >= perDay) return false;
    calls.push(t);
    return true;
  };
}

// 테스트에서 AI 호출과 제한을 주입할 수 있다
export function createBreakdownRouter({ ask = askLlm, allow = callLimiter() } = {}) {
  const router = Router();

  // POST /api/breakdown { title } — 제안만 돌려주고 저장하지 않는다. LLM 이 실패하거나 제한에 걸려도 500 대신 fallback
  router.post('/', async (req, res) => {
    const title = req.body?.title;
    if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 100) {
      return res.status(400).json({ error: '작업 제목을 입력해 주세요.' });
    }

    const raw = allow() ? await ask(prompt(title.trim()), asTitleArray) : null;
    const subtasks = parseSubtasks(raw, title.trim());
    res.json({ subtasks, source: subtasks.length ? 'ai' : 'fallback' });
  });

  return router;
}

export default createBreakdownRouter();
