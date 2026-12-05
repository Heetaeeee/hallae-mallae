// 같은 자원의 PATCH는 앞 요청이 끝난 뒤 보낸다.
// 다른 자원의 저장은 서로 기다리지 않는다.
export function createPatchQueue(send) {
  const pending = new Map();

  return async (path, body) => {
    // 기다리는 동안 입력값이 바뀌어도 이 요청의 값은 유지한다.
    const payload = { ...body };
    const previous = pending.get(path) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(() => send(path, payload));

    pending.set(path, current);

    try {
      return await current;
    } finally {
      if (pending.get(path) === current) pending.delete(path);
    }
  };
}
