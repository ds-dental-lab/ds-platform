// 센터 FlowTemp 화면의 규칙 (2026-12-02)
import { describe, expect, it } from 'vitest';
import {
  canHideFlow,
  clinicTally,
  creditsTone,
  flowBucket,
  flowCounts,
  flowList,
  flowResult,
  parseShow,
  flowHand,
  flowSpans,
  flowView,
  minutesLabel,
  sortFlow,
  tickSeconds,
  type FlowJob,
} from '@/server/domain/flowtemp-board';
import { PAUSE_MARK, type AutoJob } from '@/server/domain/auto-print';

const NOW = new Date('2026-12-02T16:00:00+09:00').getTime();

const job = (over: Partial<AutoJob> = {}): AutoJob => ({
  step: 'waiting_design',
  bedClearedAt: null,
  percent: null,
  failedAt: null,
  failedReason: null,
  designNote: null,
  designStage: null,
  finishedAt: null,
  startedAt: null,
  ...over,
});

const row = (over: Partial<FlowJob> = {}, j: Partial<AutoJob> = {}): FlowJob => ({
  orderId: 'o1',
  orderNo: 'ORD-261202-003',
  orderStatus: 'received',
  clinicName: '가 치과',
  patientLabel: '환자',
  teeth: [35],
  createdAt: '2026-12-02T15:30:00+09:00',
  designedAt: null,
  designFileId: null,
  dismissedAt: null,
  designTries: 0,
  reprints: 0,
  pauses: 0,
  job: job(j),
  ...over,
});

describe('어느 묶음에 놓을까', () => {
  it('다 나온 것은 끝난 것 — 치과가 치웠어도', () => {
    expect(flowBucket(row({ dismissedAt: '2026-12-02T15:50:00+09:00' }, { step: 'done' }))).toBe('finished');
  });

  it('★ 취소된 주문·그만둔 건은 닫힌 것 — 빨갛게 남기지 않습니다', () => {
    expect(flowBucket(row({ orderStatus: 'cancelled' }, { designStage: 'stalled' }))).toBe('closed');
    expect(flowBucket(row({ dismissedAt: '2026-12-02T15:50:00+09:00' }, { step: 'failed' }))).toBe('closed');
  });

  it('포기한 설계도 닫힌 것 — 치과에 "평소대로" 가 이미 갔습니다', () => {
    expect(flowBucket(row({}, { designStage: 'ended' }))).toBe('closed');
  });

  it('멈춘 설계·실패한 출력·일시 정지는 멈춘 것', () => {
    expect(flowBucket(row({}, { designStage: 'stalled' }))).toBe('trouble');
    expect(flowBucket(row({}, { step: 'failed', failedAt: 'printing' }))).toBe('trouble');
    expect(flowBucket(row({}, { step: 'printing', failedReason: `${PAUSE_MARK}필라멘트` }))).toBe('trouble');
  });

  it('나머지는 도는 것', () => {
    expect(flowBucket(row({}, { designStage: 'analyzing' }))).toBe('running');
    expect(flowBucket(row({}, { step: 'printing', percent: 40 }))).toBe('running');
  });
});

describe('누가 손써야 하나', () => {
  it('★ 스캔 문제는 치과 — 교합이 안 맞물린 건도', () => {
    const note = '위아래 스캔이 맞물리지 않아 교합을 맞추지 못했습니다 — 교합(바이트)을 다시 스캔해 올려 주세요';
    expect(flowHand(row({}, { designStage: 'stalled', designNote: note }))).toBe('치과');
  });

  it('★ 횟수·로그인 같은 장비 문제는 센터', () => {
    expect(flowHand(row({}, { designStage: 'stalled', designNote: '이번 달 내보내기 건수가 없습니다' }))).toBe('센터');
    expect(flowHand(row({}, { designStage: 'stalled', designNote: '로그인이 풀렸습니다' }))).toBe('센터');
  });

  it('잠깐의 문제는 기계가 스스로 다시', () => {
    expect(flowHand(row({}, { designStage: 'stalled', designNote: '알 수 없는 문제' }))).toBe('기계');
  });

  it('출력판을 비워야 넘어가는 자리는 치과', () => {
    expect(flowHand(row({}, { step: 'queued' }))).toBe('치과');
    expect(flowHand(row({}, { step: 'queued', bedClearedAt: '2026-12-02T15:40:00+09:00' }))).toBeNull();
  });

  it('출력 실패·일시 정지는 치과 프린터 앞의 일', () => {
    expect(flowHand(row({}, { step: 'failed', failedAt: 'printing' }))).toBe('치과');
    expect(flowHand(row({}, { step: 'printing', failedReason: `${PAUSE_MARK}필라멘트` }))).toBe('치과');
  });

  it('도는 것·끝난 것·닫힌 것은 아무도 아닙니다', () => {
    expect(flowHand(row({}, { designStage: 'generating' }))).toBeNull();
    expect(flowHand(row({}, { step: 'done' }))).toBeNull();
    expect(flowHand(row({ orderStatus: 'cancelled' }, { designStage: 'stalled' }))).toBeNull();
  });
});

describe('걸린 시간', () => {
  it('주문 → 설계 → 출력 시작 → 끝', () => {
    const s = flowSpans(
      row(
        { designedAt: '2026-12-02T15:33:00+09:00' },
        { step: 'done', startedAt: '2026-12-02T15:34:00+09:00', finishedAt: '2026-12-02T15:39:00+09:00' },
      ),
    );
    expect(s).toEqual({ design: 3, wait: 1, print: 5, total: 9 });
  });

  it('★ 모르는 칸은 비웁니다 — 지어내지 않습니다', () => {
    expect(flowSpans(row())).toEqual({ design: null, wait: null, print: null, total: null });
  });

  it('★ 다시 뽑은 건은 마지막 출력 시간만 — 주문부터의 시간은 뜻이 없어집니다', () => {
    const s = flowSpans(
      row(
        { designedAt: '2026-12-02T11:46:00+09:00', createdAt: '2026-12-02T11:43:00+09:00', reprints: 1 },
        { step: 'done', startedAt: '2026-12-02T15:17:00+09:00', finishedAt: '2026-12-02T15:24:00+09:00' },
      ),
    );
    expect(s).toEqual({ design: null, wait: null, print: 7, total: null });
  });

  it('글로', () => {
    expect(minutesLabel(9)).toBe('9분');
    expect(minutesLabel(65)).toBe('1시간 5분');
    expect(minutesLabel(120)).toBe('2시간');
    expect(minutesLabel(60 * 24 * 2)).toBe('2일');
    expect(minutesLabel(null)).toBe('—');
  });
});

describe('순서와 치과별 건수', () => {
  const rows = [
    flowView(row({ orderId: 'a', createdAt: '2026-12-02T15:00:00+09:00' }, { designStage: 'stalled' }), NOW),
    flowView(row({ orderId: 'b', createdAt: '2026-12-02T14:00:00+09:00' }, { designStage: 'stalled' }), NOW),
    flowView(row({ orderId: 'c' }, { step: 'done', finishedAt: '2026-12-02T12:00:00+09:00' }), NOW),
    flowView(row({ orderId: 'd' }, { step: 'done', finishedAt: '2026-12-02T15:39:00+09:00' }), NOW),
    flowView(row({ orderId: 'e', clinicName: '나 치과', orderStatus: 'cancelled' }), NOW),
  ];

  it('멈춘 것은 오래된 것부터, 끝난 것은 새것부터', () => {
    const sorted = sortFlow(rows);
    expect(sorted.filter((r) => r.bucket === 'trouble').map((r) => r.orderId)).toEqual(['b', 'a']);
    expect(sorted.filter((r) => r.bucket === 'finished').map((r) => r.orderId)).toEqual(['d', 'c']);
  });

  it('치과별로 들어온 건·다 나옴·포기·도는 중', () => {
    expect(clinicTally(rows)).toEqual([
      { clinicName: '가 치과', total: 4, done: 2, closed: 0, open: 2 },
      { clinicName: '나 치과', total: 1, done: 0, closed: 1, open: 0 },
    ]);
  });
});

describe('남은 내보내기 횟수의 빛깔', () => {
  it('★ 모르면 모름 — 0 으로 보이지 않습니다', () => {
    expect(creditsTone(undefined)).toBe('unknown');
    expect(creditsTone(null)).toBe('unknown');
  });

  it('5건 이하는 모자람, 0 은 다 떨어짐', () => {
    expect(creditsTone(20)).toBe('ok');
    expect(creditsTone(5)).toBe('low');
    expect(creditsTone(0)).toBe('empty');
  });
});

describe('다시 읽는 간격 — 도는 것이 없으면 늦춥니다', () => {
  it('도는 것이나 멈춘 것이 있으면 30초', () => {
    expect(tickSeconds([{ bucket: 'finished' }, { bucket: 'running' }])).toBe(30);
    expect(tickSeconds([{ bucket: 'trouble' }])).toBe(30);
  });

  it('★ 끝난 것·닫힌 것뿐이거나 비어 있으면 2분', () => {
    expect(tickSeconds([{ bucket: 'finished' }, { bucket: 'closed' }])).toBe(120);
    expect(tickSeconds([])).toBe(120);
  });
});

describe('임시치아 목록 — 골라 보기 (사용자 2026-12-02)', () => {
  const rows = [
    flowView(row({ orderId: 'old', createdAt: '2026-11-30T10:00:00+09:00' }, { step: 'done', finishedAt: '2026-11-30T10:09:00+09:00' }), NOW),
    flowView(row({ orderId: 'run', createdAt: '2026-12-02T15:50:00+09:00' }, { designStage: 'generating' }), NOW),
    flowView(row({ orderId: 'stop', createdAt: '2026-12-02T15:40:00+09:00' }, { designStage: 'stalled' }), NOW),
    flowView(row({ orderId: 'gone', createdAt: '2026-12-01T16:24:00+09:00', orderStatus: 'cancelled' }, { designStage: 'ended' }), NOW),
  ];

  it('전체는 주문한 때가 새것부터', () => {
    expect(flowList(rows, 'all').map((r) => r.orderId)).toEqual(['run', 'stop', 'gone', 'old']);
  });

  it('다 나옴 · 도는 중(멈춘 것 포함) · 포기·취소', () => {
    expect(flowList(rows, 'done').map((r) => r.orderId)).toEqual(['old']);
    expect(flowList(rows, 'open').map((r) => r.orderId)).toEqual(['run', 'stop']);
    expect(flowList(rows, 'closed').map((r) => r.orderId)).toEqual(['gone']);
  });

  it('주소의 값이 이상하면 전체로', () => {
    expect(parseShow(undefined)).toBe('all');
    expect(parseShow('nope')).toBe('all');
    expect(parseShow(['closed', 'done'])).toBe('closed');
  });

  it('★ 닫힌 건은 왜 닫혔는지를 말합니다', () => {
    expect(flowResult(rows[3])).toBe('주문 취소');
    expect(flowResult(flowView(row({ dismissedAt: '2026-12-02T15:50:00+09:00' }, { step: 'failed' }), NOW))).toBe('치과가 그만둠');
    expect(flowResult(flowView(row({}, { designStage: 'ended' }), NOW))).toBe('평소대로 진행');
    expect(flowResult(rows[0])).toBe('출력 완료');
  });
});

describe('목록에서 지우기 (사용자 2026-12-02)', () => {
  it('끝난 것·닫힌 것은 지울 수 있습니다', () => {
    expect(canHideFlow({ bucket: 'finished' })).toBe(true);
    expect(canHideFlow({ bucket: 'closed' })).toBe(true);
  });

  it('★ 도는 것·멈춘 것은 못 지웁니다 — 손써야 할 건이 사라지면 아무도 모릅니다', () => {
    expect(canHideFlow({ bucket: 'running' })).toBe(false);
    expect(canHideFlow({ bucket: 'trouble' })).toBe(false);
  });
});

describe('폰 홈 카드에 적을 수', () => {
  it('멈춘 것·도는 것만 센다 — 끝난 것·닫힌 것은 안 센다', () => {
    expect(
      flowCounts([
        row({}, { designStage: 'stalled' }),
        row({}, { step: 'printing', percent: 40 }),
        row({}, { designStage: 'analyzing' }),
        row({}, { step: 'done' }),
        row({ orderStatus: 'cancelled' }, { designStage: 'stalled' }),
      ]),
    ).toEqual({ trouble: 1, running: 2 });
  });

  it('없으면 0·0', () => {
    expect(flowCounts([])).toEqual({ trouble: 0, running: 0 });
  });
});
