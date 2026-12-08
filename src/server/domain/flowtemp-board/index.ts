// =========================================================
// 놓을 위치: src/server/domain/flowtemp-board/index.ts
//
// 센터의 FlowTemp 화면 — 임시치아가 지금 어떻게 돌고 있는지 한 화면에 (사용자 요청 2026-12-02).
//
// ★ 왜 — 전에는 세 군데를 따로 봐야 했습니다: 주문목록의 임시치아 필터, 주문 상세의 FlowTemp 칸,
//   기기 상태. "그 건 어떻게 됐지?" 를 알려면 DB 를 읽어야 했습니다.
// ★ 새 정보를 만들지 않습니다 — 이미 있는 작업 줄·기기 상태를 모아 보여 줄 뿐입니다.
//   상태 글은 치과 책갈피와 **같은 규칙**(domain/auto-print 의 boardRow)을 씁니다. 센터와 치과가
//   같은 건을 다른 말로 부르면 전화로 맞춰 보다 헷갈립니다.
// ★ 센터 관리자만 봅니다. 여기서 주문을 고치지 않습니다 — 누르면 주문 상세로 갑니다.
// =========================================================

import { boardRow, designVerdict, pausedReason, type AutoJob, type BoardRow } from '@/server/domain/auto-print';
import { CREDITS_LOW } from '@/server/domain/device-health';

export interface FlowJob {
  orderId: string;
  orderNo: string;
  orderStatus: string;
  clinicName: string;
  patientLabel: string;
  teeth: number[];
  /** 주문이 들어온 때 (작업 줄이 생긴 때) */
  createdAt: string;
  /** 설계 파일이 주문에 올라온 때. 아직이면 null */
  designedAt: string | null;
  /** 그 설계 파일 — 목록에서 바로 내려받습니다. 없으면 null */
  designFileId: string | null;
  /** 치과가 ✕ 로 그만둔 때 */
  dismissedAt: string | null;
  /** 설계를 스스로 다시 건 횟수 */
  designTries: number;
  /** 다시 뽑기 횟수 */
  reprints: number;
  /** 출력 중 멈춘(일시 정지) 횟수 */
  pauses: number;
  job: AutoJob;
}

/** 화면의 네 묶음 */
export type FlowBucket = 'trouble' | 'running' | 'finished' | 'closed';

/**
 * 어느 묶음에 놓을까.
 *
 * ★ 취소된 주문·치과가 그만둔 건은 '닫힌 것' — 빨갛게 남겨 두면 진짜 멈춘 건이 묻힙니다.
 *   (다 나온 뒤 치운 것은 '끝난 것' 입니다 — 출력은 된 것입니다.)
 * ★ 포기한 설계(ended)도 닫힌 것 — 치과에 "평소대로" 가 이미 갔고, 기계가 더 할 일이 없습니다.
 */
export function flowBucket(row: FlowJob): FlowBucket {
  const { job } = row;
  if (job.step === 'done') return 'finished';
  if (row.orderStatus === 'cancelled' || row.dismissedAt) return 'closed';
  if (job.step === 'waiting_design' && job.designStage === 'ended') return 'closed';
  if (job.step === 'failed') return 'trouble';
  if (job.step === 'waiting_design' && job.designStage === 'stalled') return 'trouble';
  if (pausedReason(job)) return 'trouble';
  return 'running';
}

/** 지금 누가 손써야 하나. 아무도 아니면 null (기계가 돌고 있거나 끝남) */
export type FlowHand = '치과' | '센터' | '기계';

/**
 * ★ 멈춘 설계는 까닭에 따라 임자가 다릅니다 (domain/auto-print 의 designVerdict 와 같은 눈).
 *     스캔·치식 → 치과 / 계정·장비 → 센터 / 잠깐의 문제 → 기계가 스스로 다시.
 * ★ 출력 쪽(실패·일시 정지·출력판 비우기)은 치과 프린터 앞의 일입니다.
 */
export function flowHand(row: FlowJob): FlowHand | null {
  const { job } = row;
  const bucket = flowBucket(row);
  if (bucket === 'finished' || bucket === 'closed') return null;
  if (job.step === 'failed') return '치과';
  if (pausedReason(job)) return '치과';
  if (job.step === 'waiting_design' && job.designStage === 'stalled') {
    const verdict = designVerdict(job.designNote, row.designTries);
    if (verdict === 'wait_scan' || verdict === 'fix_tooth') return '치과';
    if (verdict === 'hold') return '센터';
    return '기계';
  }
  // 출력판을 비워야 넘어가는 자리
  if (job.step === 'queued' && !job.bedClearedAt) return '치과';
  return null;
}

const minutesBetween = (from: string | null, to: string | null): number | null => {
  if (!from || !to) return null;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
};

export interface FlowSpans {
  /** 주문 → 설계가 올라옴 */
  design: number | null;
  /** 설계가 올라옴 → 프린터가 뽑기 시작 (출력판 비우기를 기다린 시간이 여기 듭니다) */
  wait: number | null;
  /** 뽑기 시작 → 다 나옴 */
  print: number | null;
  /** 주문 → 다 나옴 */
  total: number | null;
}

/**
 * 걸린 시간(분). 모르는 칸은 null — 지어내지 않습니다.
 *
 * ★ 다시 뽑은 건은 **마지막 출력 시간만** 남깁니다 (2026-12-02 실제 자료로 봄). 시작·끝 시각이 다시 뽑은
 *   때의 것으로 바뀌어서, 그대로 빼면 "주문부터 3시간 41분 · 출력 대기 3시간 32분" 처럼 나옵니다 —
 *   오전에 9분 만에 나온 건을 오후에 한 번 더 뽑았을 뿐인데요.
 */
export function flowSpans(row: FlowJob): FlowSpans {
  const { job } = row;
  if (row.reprints > 0) {
    return { design: null, wait: null, print: minutesBetween(job.startedAt ?? null, job.finishedAt ?? null), total: null };
  }
  return {
    design: minutesBetween(row.createdAt, row.designedAt),
    wait: minutesBetween(row.designedAt, job.startedAt ?? null),
    print: minutesBetween(job.startedAt ?? null, job.finishedAt ?? null),
    total: minutesBetween(row.createdAt, job.finishedAt ?? null),
  };
}

/** '9분' · '1시간 5분' · '2일' */
export function minutesLabel(min: number | null): string {
  if (min === null) return '—';
  if (min < 60) return `${min}분`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}시간${min % 60 ? ` ${min % 60}분` : ''}`;
  return `${Math.floor(min / (60 * 24))}일`;
}

/** 지금까지 얼마나 됐나(분) — 도는 건에 씁니다 */
export function elapsedMinutes(row: FlowJob, now: number): number {
  return Math.max(0, Math.round((now - new Date(row.createdAt).getTime()) / 60000));
}

export interface FlowView extends FlowJob {
  bucket: FlowBucket;
  hand: FlowHand | null;
  board: BoardRow;
  spans: FlowSpans;
}

export function flowView(row: FlowJob, now: number): FlowView {
  return { ...row, bucket: flowBucket(row), hand: flowHand(row), board: boardRow(row.job, now), spans: flowSpans(row) };
}

/** 폰 홈 카드에 적을 수 — 멈춘 것·도는 것 (2026-12-08) */
export function flowCounts(rows: FlowJob[]): { trouble: number; running: number } {
  let trouble = 0;
  let running = 0;
  for (const row of rows) {
    const bucket = flowBucket(row);
    if (bucket === 'trouble') trouble += 1;
    else if (bucket === 'running') running += 1;
  }
  return { trouble, running };
}

/** 묶음 안의 순서 — 멈춘 것·도는 것은 오래된 것부터(먼저 봐야 할 것), 끝난 것·닫힌 것은 새것부터 */
export function sortFlow(rows: FlowView[]): FlowView[] {
  const t = (r: FlowView) => new Date(r.job.finishedAt ?? r.createdAt).getTime();
  return [...rows].sort((a, b) =>
    a.bucket === 'trouble' || a.bucket === 'running' ? t(a) - t(b) : t(b) - t(a),
  );
}

export interface ClinicTally {
  clinicName: string;
  /** 들어온 건 */
  total: number;
  /** 다 나온 건 */
  done: number;
  /** 포기·취소·그만둠 */
  closed: number;
  /** 아직 도는 건 (멈춘 것 포함) */
  open: number;
}

/** 치과별 건수 — 많이 들어온 치과부터 */
export function clinicTally(rows: FlowView[]): ClinicTally[] {
  const by = new Map<string, ClinicTally>();
  for (const r of rows) {
    const t = by.get(r.clinicName) ?? { clinicName: r.clinicName, total: 0, done: 0, closed: 0, open: 0 };
    t.total += 1;
    if (r.bucket === 'finished') t.done += 1;
    else if (r.bucket === 'closed') t.closed += 1;
    else t.open += 1;
    by.set(r.clinicName, t);
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.clinicName.localeCompare(b.clinicName, 'ko'));
}

/** 목록에서 고르는 것 — 전체 / 다 나옴 / 도는 중(멈춘 것 포함) / 포기·취소 */
export type FlowShow = 'all' | 'done' | 'open' | 'closed';

export const FLOW_SHOWS: readonly { key: FlowShow; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'done', label: '다 나옴' },
  { key: 'open', label: '도는 중' },
  { key: 'closed', label: '포기·취소' },
];

/** 주소의 ?show= 값. 모르는 값이면 전체 */
export function parseShow(raw: string | string[] | undefined): FlowShow {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === 'done' || v === 'open' || v === 'closed' ? v : 'all';
}

/**
 * 임시치아 목록 (사용자 요청 2026-12-02 — "FlowTemp 목록에 임시치아 목록들 볼 수 있게").
 *
 * ★ 주문한 때가 **새것부터** 한 줄씩입니다. 위쪽 묶음(멈춘 것·도는 것)은 "지금 손쓸 것" 이고,
 *   이 목록은 "무엇이 들어왔고 어떻게 끝났나" 를 처음부터 끝까지 훑는 자리입니다.
 */
export function flowList(rows: FlowView[], show: FlowShow): FlowView[] {
  const picked = rows.filter((r) =>
    show === 'all'
      ? true
      : show === 'done'
        ? r.bucket === 'finished'
        : show === 'closed'
          ? r.bucket === 'closed'
          : r.bucket === 'running' || r.bucket === 'trouble',
  );
  return [...picked].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * 목록에서 지울 수 있는가 (사용자 요청 2026-12-02).
 *
 * ★ 끝난 것·닫힌 것만. 도는 것·멈춘 것이 화면에서 사라지면 손써야 할 건을 아무도 모릅니다.
 */
export function canHideFlow(r: { bucket: FlowBucket }): boolean {
  return r.bucket === 'finished' || r.bucket === 'closed';
}

/** 목록의 '결과' 칸 — 닫힌 건은 왜 닫혔는지, 나머지는 책갈피와 같은 상태 글 */
export function flowResult(r: FlowView): string {
  if (r.bucket === 'closed') {
    if (r.orderStatus === 'cancelled') return '주문 취소';
    if (r.dismissedAt) return '치과가 그만둠';
    return '평소대로 진행';
  }
  return r.board.status;
}

/** 도는 것·멈춘 것이 있을 때 다시 읽는 간격(초) */
export const TICK_BUSY_SEC = 30;
/** 아무것도 없을 때 */
export const TICK_IDLE_SEC = 120;

/**
 * 화면을 몇 초마다 다시 읽을까 (사용자 2026-12-02 — "30초마다 읽으면 부담되는 거 아냐?").
 *
 * ★ 하루 대부분은 도는 건이 없습니다. 그 시간에도 30초마다 읽던 것을 2분으로 늦춥니다 —
 *   부르는 횟수가 4분의 1로 줄고, 출력이 도는 동안은 전처럼 바로 보입니다.
 * ★ 새 주문은 최대 2분 늦게 보입니다. 주문이 들어오면 종 알림은 따로 울립니다.
 */
export function tickSeconds(rows: { bucket: FlowBucket }[]): number {
  return rows.some((r) => r.bucket === 'trouble' || r.bucket === 'running') ? TICK_BUSY_SEC : TICK_IDLE_SEC;
}

export type CreditsTone = 'unknown' | 'ok' | 'low' | 'empty';

/**
 * 남은 내보내기 횟수의 빛깔.
 * ★ 모르면 '모름' — 0 으로 보이면 안 됩니다. 일꾼이 한 번 내보내야 숫자가 올라옵니다.
 */
export function creditsTone(credits: number | null | undefined): CreditsTone {
  if (typeof credits !== 'number') return 'unknown';
  if (credits <= 0) return 'empty';
  return credits <= CREDITS_LOW ? 'low' : 'ok';
}
