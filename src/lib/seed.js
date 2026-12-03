// 배포 데모용 시작 데이터. DEMO_SEED=1 이고 data/db.json 이 없을 때만 store.load() 가 쓴다.
// 날짜는 오늘 기준으로 만들어서, 언제 열어도 D-day · 주차별 수행률이 그럴듯하다.
const day = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
};
const at = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString();

export function seed() {
  const members = [
    { id: 'demo-m1', name: '민수', availableHours: 12 },
    { id: 'demo-m2', name: '지은', availableHours: 8 },
    { id: 'demo-m3', name: '도현', availableHours: 5 },
  ];
  const t = (id, title, o = {}) => ({
    id: `demo-${id}`, title, parentId: null, status: 'TODO', assigneeId: null,
    dueDate: null, hours: null, estimates: {}, createdAt: at(-7), completedAt: null, ...o,
  });
  const tasks = [
    t('t1', '발표 준비', { dueDate: day(6) }),
    t('t2', '발표 자료 제작', { parentId: 'demo-t1', status: 'DOING', assigneeId: 'demo-m1', hours: 6, dueDate: day(4) }),
    t('t3', '대본 작성', { parentId: 'demo-t1', assigneeId: 'demo-m2', hours: 3, dueDate: day(5) }),
    t('t4', '발표 연습', { parentId: 'demo-t1', dueDate: day(6) }),
    t('t5', '자료 조사', { status: 'DONE', assigneeId: 'demo-m2', hours: 4, dueDate: day(-3), completedAt: at(-2) }),
    t('t6', '보고서 초안', { status: 'DONE', assigneeId: 'demo-m1', hours: 5, dueDate: day(-5), completedAt: at(-4) }),
    // 크기 미확정: 두 명만 냈으므로 아직 공개 전 (블라인드 추정 체험용)
    t('t7', '데모 영상 촬영', {
      dueDate: day(8),
      estimates: { 'demo-m1': { hours: 3, reason: '촬영 1시간 + 편집' }, 'demo-m2': { hours: 5, reason: '' } },
    }),
  ];
  return { members, tasks };
}
