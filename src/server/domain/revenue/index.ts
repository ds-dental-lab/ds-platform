// =========================================================
// 놓을 위치: src/server/domain/revenue/index.ts
//
// 매출 통계의 셈 (사용자 요청 2026-12-10 — 다른 ERP 의 운영 통계 화면을 보여 주며
// "덴플로우 통계창도 이런 식으로").
//
// ★ 매출은 **배송일** 기준입니다. 정산이 그 날의 단가로 세기 때문에
//   (ds-flow-billing-model), 여기도 같은 날에 세야 청구서와 어긋나지 않습니다.
//   접수일로 세면 "이번 달 매출" 에 아직 안 나간 것이 들어갑니다.
// ★ 리메이크·리페어는 **금액 0** 입니다 (청구하지 않는 건). 건수에는 셉니다 —
//   품목별로 다시 만든 것이 얼마나 되는지가 이 표의 쓸모입니다.
// ★ 조정(깎아 준 것)과 이월은 안 들어갑니다. 그래서 청구서 합계와 딱 같지는 않습니다.
//   화면에 그렇게 적어 둡니다.
// =========================================================

/** 배송된 보철 한 줄 */
export interface SaleRow {
  orderId: string;
  /** 배송일 (한국 달력) 'YYYY-MM-DD' */
  day: string;
  clinicOrgId: string;
  clinicName: string;
  /** '종류/재료' */
  productKey: string;
  productName: string;
  kind: 'new' | 'remake' | 'repair';
  amount: number;
  /** 단가를 안 정한 제품 — 금액이 실제보다 적습니다 */
  unpriced: boolean;
}

/** 그 달의 날 수 */
export function daysIn(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 그 달에 든 줄만 */
export function inMonth(rows: SaleRow[], yearMonth: string): SaleRow[] {
  return rows.filter((r) => r.day.startsWith(yearMonth + '-'));
}

/** 날마다의 매출 — [1일, 2일, …] */
export function dailySeries(rows: SaleRow[], yearMonth: string): number[] {
  const out = new Array<number>(daysIn(yearMonth)).fill(0);
  for (const row of inMonth(rows, yearMonth)) {
    const d = Number(row.day.slice(8, 10));
    if (d >= 1 && d <= out.length) out[d - 1] += row.amount;
  }
  return out;
}

/** 쌓아 올린 값 */
export function cumulative(series: number[]): number[] {
  let sum = 0;
  return series.map((v) => (sum += v));
}

/**
 * 어느 날까지 견줄까.
 *
 * ★ 이번 달이면 **오늘까지**, 지난 달이면 말일까지입니다. 이번 달 10일의 누적을
 *   지난달 한 달 전체와 견주면 늘 "줄었습니다" 가 나옵니다.
 */
export function compareDay(yearMonth: string, today: string): number {
  const last = daysIn(yearMonth);
  if (today.startsWith(yearMonth + '-')) return Math.min(last, Number(today.slice(8, 10)));
  return last;
}

export interface Comparison {
  /** 견준 날 (이번 달의 며칠까지) */
  day: number;
  now: number;
  before: number;
  diff: number;
  /** 지난달이 0이면 비율을 못 냅니다 */
  percent: number | null;
}

/**
 * 같은 날까지의 누적끼리 견줍니다.
 *
 * ★ 지난달이 더 짧으면(31일 ↔ 30일) 지난달은 말일까지입니다.
 */
export function compare(now: number[], before: number[], day: number): Comparison {
  const sumTo = (series: number[], d: number) =>
    series.slice(0, Math.min(d, series.length)).reduce((a, b) => a + b, 0);

  const a = sumTo(now, day);
  const b = sumTo(before, day);

  return {
    day,
    now: a,
    before: b,
    diff: a - b,
    percent: b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null,
  };
}

export interface ProductTally {
  key: string;
  name: string;
  amount: number;
  prevAmount: number;
  /** 만든 개수 (신규 + 리메이크 + 리페어) */
  made: number;
  prevMade: number;
  fresh: number;
  remakes: number;
  repairs: number;
  unpriced: boolean;
}

/** 품목별 — 매출 큰 것부터, 같으면 많이 만든 것부터 */
export function tallyProducts(rows: SaleRow[], prevRows: SaleRow[]): ProductTally[] {
  const map = new Map<string, ProductTally>();

  const seat = (row: SaleRow) => {
    const found = map.get(row.productKey) ?? {
      key: row.productKey,
      name: row.productName,
      amount: 0,
      prevAmount: 0,
      made: 0,
      prevMade: 0,
      fresh: 0,
      remakes: 0,
      repairs: 0,
      unpriced: false,
    };
    map.set(row.productKey, found);
    return found;
  };

  for (const row of rows) {
    const t = seat(row);
    t.amount += row.amount;
    t.made += 1;
    if (row.kind === 'new') t.fresh += 1;
    else if (row.kind === 'remake') t.remakes += 1;
    else t.repairs += 1;
    t.unpriced = t.unpriced || row.unpriced;
  }

  for (const row of prevRows) {
    const t = seat(row);
    t.prevAmount += row.amount;
    t.prevMade += 1;
  }

  return [...map.values()]
    // 이번 달에 하나도 없는 품목은 표에서 뺍니다 — 지난달 것만으로 줄이 늘어납니다
    .filter((t) => t.made > 0)
    .sort((a, b) => b.amount - a.amount || b.made - a.made || a.name.localeCompare(b.name, 'ko'));
}

export interface ClinicSales {
  orgId: string;
  name: string;
  amount: number;
  prevAmount: number;
  /** 배송된 주문 수 */
  orders: number;
}

/** 거래처별 — 매출 큰 곳부터 */
export function tallyClinicSales(rows: SaleRow[], prevRows: SaleRow[]): ClinicSales[] {
  const map = new Map<string, ClinicSales & { seen: Set<string> }>();

  const seat = (row: SaleRow) => {
    const found = map.get(row.clinicOrgId) ?? {
      orgId: row.clinicOrgId,
      name: row.clinicName,
      amount: 0,
      prevAmount: 0,
      orders: 0,
      seen: new Set<string>(),
    };
    map.set(row.clinicOrgId, found);
    return found;
  };

  for (const row of rows) {
    const t = seat(row);
    t.amount += row.amount;
    t.seen.add(row.orderId);
  }
  for (const row of prevRows) seat(row).prevAmount += row.amount;

  return [...map.values()]
    .map(({ seen, ...rest }) => ({ ...rest, orders: seen.size }))
    .filter((t) => t.orders > 0)
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ko'));
}

/** 주문 수 (한 주문에 보철이 여럿이어도 한 건) */
export function countOrders(rows: SaleRow[]): number {
  return new Set(rows.map((r) => r.orderId)).size;
}

/** 1,234,000원 */
export function won(value: number): string {
  return `${Math.round(value).toLocaleString('ko-KR')}원`;
}
