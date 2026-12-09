// =========================================================
// 놓을 위치: src/server/domain/billing/index.ts
//
// 정산 기간 규칙. (사용자 확정 2026-08-11)
//
// 큰 틀
//   기간 귀속   실제 배송일(shipped_at) 이 든 달
//   대상        배송으로 넘어간 건. 리메이크·리페어는 청구 제외
//   추가금액    '그때 열려 있는 기간' 에 붙습니다
//
// ★ '요청시한 전인가 후인가' 로 따지지 않습니다.
//   요청시한 8/20 인 건에 8/25 에 차액이 생겼다고 합시다. 시한은 지났지만
//   8월은 아직 안 닫혔습니다. 다음 달로 미룰 이유가 없습니다.
//   '마감했는가' 하나로 보면 경우를 나눌 필요가 없어집니다.
//
// ★ 마감일을 여기에 박지 않습니다.
//   26일이든 다음달 1일이든, 나중에 자동으로 바뀌든, 이 파일은 그대로입니다.
//   "열려 있는 기간 중 가장 이른 것" 만 알면 됩니다.
// =========================================================

import type { IsoDate } from '../week';

/** '2026-08' */
export type YearMonth = string;

export interface PeriodState {
  yearMonth: YearMonth;
  closed: boolean;
}

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidYearMonth(value: string): boolean {
  return YEAR_MONTH.test(value);
}

/** 날짜가 속한 달. '2026-08-31T23:00:00Z' 같은 시각도 받습니다 */
export function yearMonthOf(when: string): YearMonth {
  return when.slice(0, 7);
}

/** 다음 달. 12월은 해를 넘깁니다 */
export function nextYearMonth(ym: YearMonth): YearMonth {
  const [year, month] = ym.split('-').map(Number);
  return month === 12
    ? `${year + 1}-01`
    : `${year}-${String(month + 1).padStart(2, '0')}`;
}

/** 지난 달. 1월은 해를 내려갑니다 */
export function prevYearMonth(ym: YearMonth): YearMonth {
  const [year, month] = ym.split('-').map(Number);
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`;
}

// ---------- 기준일이 기간을 가릅니다 (거래처마다 다릅니다) ----------
//
// ★ 정산 기준일은 거래처 설정입니다 (organizations.closing_day).
//   한 달이 모두에게 같은 날 시작하지 않습니다 —
//     1일  치과 → 08-01 ~ 08-31
//     26일 치과 → 07-26 ~ 08-25
//   둘 다 '2026-08 정산' 입니다. **끝나는 달**로 이름을 붙입니다.
//
// ★ 기준일은 1~28 만 받습니다.
//   29·30·31 로 두면 2월에 그 날이 없어 기간이 끊깁니다.
//   '말일' 이 필요하면 1일 기준과 같은 뜻이라 1일로 적습니다.

export const MIN_CLOSING_DAY = 1;
export const MAX_CLOSING_DAY = 28;

/**
 * 고를 수 있는 정산 기준일 (사용자탭 · 치과 계정정보 공통).
 * ★ 2026-09-11 부터 치과가 스스로 고릅니다 — 바꾼 직후 한 번은 effectivePeriodRange 가 경계를 맞춥니다.
 */
export const CLOSING_DAY_CHOICES = [1, 26] as const;

export function isClosingDayChoice(day: number): boolean {
  return (CLOSING_DAY_CHOICES as readonly number[]).includes(day);
}

export function isValidClosingDay(day: number): boolean {
  return Number.isInteger(day) && day >= MIN_CLOSING_DAY && day <= MAX_CLOSING_DAY;
}

export interface PeriodRange {
  /** 첫날 (포함) */
  from: IsoDate;
  /** 끝날 (포함) */
  to: IsoDate;
}

function lastDayOfMonth(year: number, month: number): number {
  // month 는 1~12. 다음 달 0일 = 이 달 마지막 날
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function iso(ym: YearMonth, day: number): IsoDate {
  return `${ym}-${String(day).padStart(2, '0')}`;
}

/**
 * '2026-08' 정산이 실제로 어느 날부터 어느 날까지인가.
 *
 *   기준일 1일  → 2026-08-01 ~ 2026-08-31
 *   기준일 26일 → 2026-07-26 ~ 2026-08-25
 *
 * ★ 1일은 지난달로 넘어가지 않습니다.
 *   1일 기준이면 그 달이 통째로 그 달입니다. 다른 날만 앞달에서 시작합니다.
 */
export function periodRange(ym: YearMonth, closingDay: number): PeriodRange {
  const day = clampClosingDay(closingDay);

  if (day === 1) {
    const [year, month] = ym.split('-').map(Number);
    return { from: iso(ym, 1), to: iso(ym, lastDayOfMonth(year, month)) };
  }

  return { from: iso(prevYearMonth(ym), day), to: iso(ym, day - 1) };
}

/**
 * 이 날짜(배송일)가 드는 정산 달.
 *
 *   26일 기준에서 08-25 는 2026-08, 08-26 은 벌써 2026-09 입니다.
 *
 * ★ periodRange 의 역입니다. 둘이 어긋나면 어느 건이 어느 달에도
 *   안 잡히거나 두 달에 겹쳐 잡힙니다. 테스트가 왕복을 잠급니다.
 */
export function periodOfDate(when: string, closingDay: number): YearMonth {
  const day = clampClosingDay(closingDay);
  const ym = yearMonthOf(when);
  const dayOfMonth = Number(when.slice(8, 10));

  return day > 1 && dayOfMonth >= day ? nextYearMonth(ym) : ym;
}

// ---------- 기준일을 바꾼 뒤의 기간 (2026-09-11) ----------

/** 이미 만들어 둔 정산 기간 — billing_periods 의 period_from · period_to */
export interface StoredPeriod {
  yearMonth: YearMonth;
  from: IsoDate;
  to: IsoDate;
}

function shiftDay(date: IsoDate, days: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * 이 달 정산이 **실제로** 어느 날부터 어느 날까지인가 — 기준일이 바뀐 적이 있어도.
 *
 * ★ 치과가 기준일을 스스로 고르게 되면서 생긴 규칙입니다 (사용자 요청 2026-09-11).
 *   periodRange 만 쓰면 바꾼 순간 경계가 어긋납니다.
 *     26일 → 1일 : 8월(07-26~08-25)을 닫은 뒤 9월이 09-01 부터 → 08-26~08-31 이 **아무 달에도 안 듦**
 *     1일 → 26일 : 8월(08-01~08-31)을 닫은 뒤 9월이 08-26 부터 → 08-26~08-31 이 **두 번 청구**
 *
 * ★ 그래서
 *   ① 이미 만든 기간은 **저장된 날짜 그대로** (그때의 기준일로 박아 둔 것)
 *   ② 만든 기간 **바로 다음** 기간은 그 기간이 끝난 **다음 날부터** 시작
 *      → 바꾼 직후 한 번만 길어지거나 짧아지고, 그 뒤로는 새 기준일대로 갑니다
 *   ③ 바로 뒤에 만든 기간이 있으면 그 **전날까지** (겹치지도 비지도 않게)
 *
 * ★ effectivePeriodOfDate 와 서로의 역입니다 — 어떤 날짜든 정확히 한 달에만 듭니다 (테스트가 잠급니다).
 */
export function effectivePeriodRange(
  ym: YearMonth,
  closingDay: number,
  stored: readonly StoredPeriod[],
): PeriodRange {
  const own = stored.find((p) => p.yearMonth === ym);
  if (own) return { from: own.from, to: own.to };

  const base = periodRange(ym, closingDay);
  let { from, to } = base;

  const before = stored.filter((p) => p.yearMonth < ym).sort((a, b) => (a.yearMonth < b.yearMonth ? 1 : -1))[0];
  if (before) {
    const adjacent = nextYearMonth(before.yearMonth) === ym;
    if (adjacent || from <= before.to) from = shiftDay(before.to, 1);
  }

  const after = stored.filter((p) => p.yearMonth > ym).sort((a, b) => (a.yearMonth < b.yearMonth ? -1 : 1))[0];
  if (after) {
    const adjacent = nextYearMonth(ym) === after.yearMonth;
    if (adjacent || to >= after.from) to = shiftDay(after.from, -1);
  }

  return from <= to ? { from, to } : base;
}

/**
 * 이 날짜(배송일)가 **실제로** 드는 정산 달 — effectivePeriodRange 의 역.
 *
 *   저장된 기간 안이면        → 그 달
 *   마지막 저장 기간 뒤인데    → 기준일로 셈한 달이 그 기간 이하이면 **그 다음 달**
 *   (26일 → 1일로 바꾼 뒤 08-28 배송은 닫힌 8월이 아니라 9월)
 */
export function effectivePeriodOfDate(
  when: string,
  closingDay: number,
  stored: readonly StoredPeriod[],
): YearMonth {
  const date = when.slice(0, 10);
  const hit = stored.find((p) => p.from <= date && date <= p.to);
  if (hit) return hit.yearMonth;

  let ym = periodOfDate(date, closingDay);

  // 이 날짜보다 앞서 끝난 저장 기간 중 가장 늦은 것
  const before = stored
    .filter((p) => p.to < date)
    .sort((a, b) => (a.yearMonth < b.yearMonth ? 1 : -1))[0];
  if (before && ym <= before.yearMonth) ym = nextYearMonth(before.yearMonth);

  // 그 달의 실제 범위를 벗어나면(뒤에 저장 기간이 있어 잘린 경우) 앞뒤로 한 칸
  const range = effectivePeriodRange(ym, closingDay, stored);
  if (date < range.from) return prevYearMonth(ym);
  if (date > range.to) return nextYearMonth(ym);
  return ym;
}

/** 잘못된 기준일이 와도 화면이 죽지 않게 1~28 안으로 당깁니다 */
function clampClosingDay(day: number): number {
  if (!Number.isFinite(day)) return MIN_CLOSING_DAY;
  return Math.min(MAX_CLOSING_DAY, Math.max(MIN_CLOSING_DAY, Math.trunc(day)));
}

// ---------- HOME 금액 카드가 셀 구간 ----------

/** 구간을 무엇으로 갈랐는가 */
export type MoneyBasis = 'period' | 'calendar';

/** 어느 날짜로 세는가 */
export type MoneyCountBy = 'received' | 'shipped';

export interface MoneyRange extends PeriodRange {
  basis: MoneyBasis;
  countBy: MoneyCountBy;
}

/**
 * HOME 의 금액 카드가 더할 구간과, 그 안에서 무엇을 셀지. (사용자 결정 2026-08-12)
 *
 * ★ 치과만 **접수일**로 셉니다.
 *   *"치과는 접수기준, 디자인센터는 배송일 기준으로"*.
 *   치과가 HOME 에서 알고 싶은 것은 청구서가 아니라 **"이번 달에 얼마나
 *   쓰고 있나"** 입니다. 8월에 스무 건을 넣었는데 아직 두 건만 나갔다면,
 *   배송으로 세는 숫자는 그 달의 씀씀이를 전혀 안 보여 줍니다.
 *
 * ★ 디자인센터·기공소는 **배송일**입니다.
 *   이쪽 숫자는 실제로 주고받을 돈입니다. 청구의 근거가 나간 물건이라
 *   정산과 같은 잣대여야 합니다 (isBillable 도 배송을 봅니다).
 *   기공소에는 '접수' 라는 시점 자체가 없습니다 — 배정으로 시작합니다.
 *
 * ★ 그래서 치과 HOME 과 치과 정산은 **일부러 다른 숫자**입니다.
 *   하나는 넣은 것, 하나는 나간 것입니다. 화면이 그렇다고 말해 줘야 합니다.
 *
 * ★ 구간은 치과·기공소가 **자기 정산기간**, 디자인센터만 **달력 월**.
 *   당사자가 하나면 기준일이 하나로 정해집니다. 26일 치과의 HOME 이
 *   달력 8월을 보여 주면 옆의 정산과 시작·끝이 어긋납니다.
 *   디자인센터의 금액은 기준일이 제각각인 치과 여럿을 더한 값이라
 *   '이번 정산기간' 이라는 것이 아예 없습니다 — 없는 기준을 지어내느니
 *   달력 월이라고 밝히는 편이 낫습니다.
 */
export function moneyRange(
  today: IsoDate,
  orgType: 'clinic' | 'design_center' | 'lab',
  closingDay: number,
): MoneyRange {
  return moneyRanges(today, orgType, closingDay, 1)[0];
}

/**
 * 금액 추이 그래프가 쓸 구간들. **오래된 것부터**, 마지막이 이번 구간입니다.
 *
 * ★ 달력 월이 아니라 정산 구간으로 자릅니다 (치과·기공소).
 *   26일 기준 치과에게 '7월' 은 06-26~07-25 입니다. 그래프만 달력 월로
 *   그리면 막대 하나하나가 정산서와 다른 것을 말하게 됩니다.
 *
 * ★ 구간은 서로 겹치지도, 사이가 비지도 않습니다.
 *   periodRange 와 periodOfDate 가 서로의 역이라 (테스트가 잠급니다)
 *   어떤 날짜든 정확히 한 구간에만 듭니다. 그래서 어느 건도 두 번
 *   세어지거나 통째로 빠지지 않습니다.
 *
 * ★ 마지막 구간은 **아직 안 끝났습니다.**
 *   다 지난 달들과 나란히 두면 "이번 달은 왜 이렇게 적나" 로 읽힙니다.
 *   화면이 그 막대를 달리 그려야 합니다.
 */
export function moneyRanges(
  today: IsoDate,
  orgType: 'clinic' | 'design_center' | 'lab',
  closingDay: number,
  count = 6,
  /** 이미 만든 정산 기간 — 기준일을 바꾼 직후에도 경계가 정산과 같게 (2026-09-11) */
  stored: readonly StoredPeriod[] = [],
): MoneyRange[] {
  // 디자인센터는 거래처 기준일이 제각각이라 달력 월(=기준일 1일)로 갑니다
  const day = orgType === 'design_center' ? 1 : closingDay;

  const shape = {
    basis: (orgType === 'design_center' ? 'calendar' : 'period') as MoneyBasis,
    countBy: (orgType === 'clinic' ? 'received' : 'shipped') as MoneyCountBy,
  };

  // 디자인센터는 달력 월이라 저장 기간과 무관합니다
  const known = orgType === 'design_center' ? [] : stored;

  const out: MoneyRange[] = [];
  let ym = effectivePeriodOfDate(today, day, known);

  for (let i = 0; i < Math.max(1, count); i++) {
    out.unshift({ ...effectivePeriodRange(ym, day, known), ...shape });
    ym = prevYearMonth(ym);
  }

  return out;
}

// ---------- 무엇을 청구하는가 ----------

export interface BillableOrder {
  /** 배송으로 넘어간 시각. 아직 안 나갔으면 null */
  shippedAt: string | null;
  /** 리메이크·리페어는 false */
  isBillable: boolean;
}

/**
 * 이 주문이 청구 대상인가.
 *
 * ★ 배송으로 넘어간 것만 셉니다.
 *   완료는 치과가 눌러야 붙는데, 안 누르고 지나가는 일이 흔합니다.
 *   물건이 나간 시점이 청구의 근거입니다.
 */
export function isBillable(order: BillableOrder): boolean {
  return order.isBillable && order.shippedAt !== null;
}

/**
 * 이 주문의 기본금액이 들어갈 달. 아직 안 나갔으면 null.
 *
 * ★ 거래처의 기준일이 필요합니다.
 *   같은 8월 26일 배송이라도 1일 치과는 8월, 26일 치과는 9월입니다.
 */
export function basePeriodOf(order: BillableOrder, closingDay: number): YearMonth | null {
  if (!isBillable(order)) return null;
  return periodOfDate(order.shippedAt!, closingDay);
}

// ---------- 어느 기간에 딱지를 찍는가 ----------

/**
 * 지금 생긴 금액을 어느 달에 붙일지 정합니다.
 *
 *   원하는 달이 열려 있으면      → 그 달
 *   마감됐으면                  → 그 뒤로 열려 있는 첫 달
 *   그마저 없으면               → 마지막 달의 다음 달 (새로 열어야 합니다)
 *
 * ★ 마감된 기간을 건드리지 않는 것이 전부입니다.
 *   한 번 나간 정산서의 숫자가 나중에 달라지면 신뢰가 무너집니다.
 */
export function postingPeriod(
  wanted: YearMonth,
  periods: PeriodState[],
): YearMonth {
  const known = new Map(periods.map((p) => [p.yearMonth, p.closed]));

  // 원하는 달이 아직 없으면 새로 열면 됩니다
  if (!known.has(wanted)) return wanted;
  if (!known.get(wanted)) return wanted;

  // 마감됐으면 뒤로 밀며 열린 달을 찾습니다
  let cursor = nextYearMonth(wanted);
  const guard = periods.length + 2; // 알려진 달 수를 넘어서면 무조건 새 달입니다

  for (let i = 0; i < guard; i++) {
    if (!known.has(cursor)) return cursor;
    if (!known.get(cursor)) return cursor;
    cursor = nextYearMonth(cursor);
  }

  return cursor;
}

// ---------- 예상 청구액 ----------

/**
 * 아직 안 나간 건까지 더한 '이번 달 예상' 에 넣을지.
 *
 * ★ 여기서만 요청시한을 씁니다.
 *   실제 청구는 배송일로 가르지만, 치과는 이번 달에 얼마가 나올지
 *   미리 알고 싶어 합니다. 그 어림셈에는 요청시한이 맞습니다.
 */
export function isExpectedIn(
  ym: YearMonth,
  order: { shippedAt: string | null; dueDate: IsoDate; isBillable: boolean },
): boolean {
  if (!order.isBillable) return false;

  // 이미 나갔으면 어림이 아니라 확정입니다
  if (order.shippedAt) return yearMonthOf(order.shippedAt) === ym;

  return yearMonthOf(order.dueDate) === ym;
}

// ---------- 보철 한 줄이 얼마인가 ----------
//
// ★ '값이 없다' 를 0원으로 삼키지 않습니다.
//   단가를 안 정한 제품을 조용히 0원으로 청구하면 돈을 못 받고,
//   그 사실을 아무도 모릅니다. 0원과 미정을 갈라 화면에 띄웁니다.

export interface BillableItem {
  /** 폰틱 자리인가. 폰틱이면 폰틱 단가를 씁니다 */
  isPontic: boolean;
  /** 치은(핑크) 포셀린을 붙였는가. 붙였으면 그 값을 더합니다 */
  hasGingival: boolean;

  /** 이 거래처에 적용되는 값들 (domain/pricing 의 resolvePrice 를 지난 뒤) */
  price: number | null;
  ponticPrice: number | null;
  pinkPrice: number | null;
}

export interface ItemAmount {
  amount: number;
  /** 쓸 단가가 비어 있었는가. 화면에서 '미정' 으로 표시해야 합니다 */
  unpriced: boolean;
}

/**
 * 보철 한 줄의 청구액.
 *
 *   폰틱이면 폰틱 단가, 아니면 판매가.
 *   치은포셀린을 붙였으면 그만큼 더합니다.
 *
 * ★ 리메이크·리페어는 여기까지 오지 않습니다 (isBillable 이 먼저 걸러냅니다).
 *   주문 단위로 걸러야 '리메이크 주문의 한 줄만 청구' 같은 일이 안 생깁니다.
 */
export function itemAmount(item: BillableItem): ItemAmount {
  const base = item.isPontic ? item.ponticPrice : item.price;

  // 치은포셀린 값을 안 정했으면 그것도 미정입니다 — 붙였는데 공짜일 리 없습니다
  const pink = item.hasGingival ? item.pinkPrice : 0;

  const unpriced = base === null || pink === null;

  return { amount: (base ?? 0) + (pink ?? 0), unpriced };
}

/** 여러 줄을 더합니다. 하나라도 미정이면 합계도 미정 표시를 답니다 */
export function sumItems(items: BillableItem[]): ItemAmount {
  return items.reduce<ItemAmount>(
    (acc, item) => {
      const one = itemAmount(item);
      return { amount: acc.amount + one.amount, unpriced: acc.unpriced || one.unpriced };
    },
    { amount: 0, unpriced: false },
  );
}

// ---------- 마감 ----------
//
// ★ 마감은 '지금까지의 셈을 굳히는 일' 입니다.
//   열린 기간의 정산 화면은 주문에서 그때그때 셉니다 — 주문이 바뀌면
//   금액도 따라 바뀝니다. 마감을 누르는 순간의 결과를 줄로 박아 두면
//   그 뒤에 무엇이 바뀌어도 지난 청구서의 숫자가 흔들리지 않습니다.

export interface ClosableRange {
  from: IsoDate;
  to: IsoDate;
}

export type CloseVerdict = { ok: true } | { ok: false; reason: string };

/**
 * 이 기간을 지금 마감해도 되는가.
 *
 * ★ 기간이 끝나기 전에는 못 닫습니다.
 *   8월(26일 기준)은 8월 25일까지입니다. 20일에 닫아 버리면
 *   21~25일에 나간 물건이 조용히 9월로 밀립니다 — 치과는 이번 달
 *   청구서에 있어야 할 건이 왜 없는지 알 수 없습니다.
 *
 * ★ 이미 닫힌 기간은 두 번 닫지 않습니다.
 *   두 번 닫으면 같은 금액이 두 줄이 됩니다.
 */
export function canClosePeriod(
  range: ClosableRange,
  today: IsoDate,
  alreadyClosed: boolean,
  itemCount = 1,
): CloseVerdict {
  if (alreadyClosed) return { ok: false, reason: '이미 마감한 기간입니다' };

  if (today <= range.to) {
    return { ok: false, reason: `${range.to} 이 지나야 마감할 수 있습니다` };
  }

  /*
    ★ 셀 것이 없으면 안 닫습니다 (사용자 요청 2026-08-13).
      실제로 7월을 연습하다가, 그 달에 나간 물건이 하나도 없는 치과 둘을
      닫아 버렸습니다. 줄이 하나도 안 굳은 빈 기간이 둘 생겼고, 청구내역이
      비어 있는 이유를 한참 찾았습니다.

    ★ **다음 달에 아무 영향이 없습니다.**
      기간 줄은 (거래처 · 연월) 마다 따로 서고, 8월 정산은 8월 배송일로만
      고릅니다. 7월을 건너뛴다고 8월이 막히거나 7월 물건이 8월로 넘어오지
      않습니다 — 애초에 7월에 물건이 없어서 못 닫은 것이니까요.
      periodRange/periodOfDate 도 앞 기간을 안 봅니다.

    ★ 0원과 '없음' 은 다릅니다.
      무상으로 0원을 매긴 건이 한 줄이라도 있으면 itemCount 는 1 이상이라
      그대로 닫힙니다. 막는 것은 **줄 자체가 없는** 경우뿐입니다.
  */
  if (itemCount <= 0) {
    return { ok: false, reason: '이 기간에 청구할 건이 없습니다' };
  }

  return { ok: true };
}

/**
 * 이 기간을 지금 **발행**해도 되는가.
 *
 * ★ 마감과 규칙이 다릅니다 (2026-08-13 — 실제로 여기서 한 번 틀렸습니다).
 *   발행 단추를 마감 규칙(`canClosePeriod`)으로 막았더니, **이미 마감된
 *   기간에서 발행이 잠겼습니다** — "이미 마감한 기간입니다" 라면서요.
 *   마감된 기간이야말로 발행만 남은 상태인데 말입니다.
 *   일괄 마감으로 닫아 둔 것들이 통째로 못 나갈 뻔했습니다.
 *
 * ★ 그래서 세 가지만 봅니다.
 *   ① 이미 나갔으면 두 번 안 냅니다.
 *   ② 청구할 건이 없으면 안 냅니다 — 빈 청구서는 문서가 아닙니다.
 *   ③ **아직 안 닫혔을 때만** 날짜를 봅니다. 발행이 마감까지 하므로,
 *      닫을 수 없는 날이면 발행도 못 합니다. 이미 닫혀 있으면 그
 *      판단은 닫을 때 이미 끝났습니다.
 */
export function canIssueInvoice(
  range: ClosableRange,
  today: IsoDate,
  closed: boolean,
  issued: boolean,
  itemCount: number,
): CloseVerdict {
  if (issued) return { ok: false, reason: '이미 발행한 기간입니다' };

  if (itemCount <= 0) {
    return { ok: false, reason: '이 기간에 청구할 건이 없습니다' };
  }

  if (!closed && today <= range.to) {
    return { ok: false, reason: `${range.to} 이 지나야 발행할 수 있습니다` };
  }

  return { ok: true };
}

/**
 * 이 조정이 **언제** 청구서에 실리는가. (사용자 신고 2026-08-13 —
 *   "주문서에서 조정금액이 정산에 적용되지 않는경우")
 *
 * ★ 버그가 아니라 **말을 안 해 준 것**이었습니다.
 *   정산은 **배송된 건만** 셉니다 (getSettlement 의 shipped_at 조건).
 *   그런데 조정은 접수 단계에서도 걸 수 있습니다. 그래서 조정을 넣고
 *   정산을 열어 본 사람은 "적용이 안 됐다" 고 읽습니다.
 *   실제로 그런 조정이 하나 있었습니다 — ORD-260812-005, 접수 상태.
 *
 * ★ 언제 붙는지를 **달까지** 알려 줍니다.
 *   "나중에 붙습니다" 로는 부족합니다. 배송일이 드는 달이 곧 그 건의
 *   정산 달이므로(periodOfDate), 배송된 건은 몇 월 청구서에 실릴지
 *   지금 알 수 있습니다.
 */
export interface AdjustmentTiming {
  /** 지금 상태로 청구서에 실릴 수 있는가 */
  willBill: boolean;
  /** 화면에 적을 한 줄 */
  note: string;
}

export function adjustmentTiming(input: {
  /** 리메이크·리페어는 청구 대상이 아닙니다 */
  billable: boolean;
  /** 배송된 날. 아직이면 null */
  shippedAt: string | null;
  closingDay: number;
}): AdjustmentTiming {
  if (!input.shippedAt) {
    return {
      willBill: false,
      note: '아직 배송 전이라 정산에 안 잡힙니다. 배송되면 이 조정이 함께 붙습니다.',
    };
  }

  const month = periodOfDate(input.shippedAt.slice(0, 10), input.closingDay);

  if (!input.billable) {
    return {
      willBill: true,
      note: `이 주문은 청구 대상이 아니지만(리메이크·리페어), 조정한 금액은 ${month} 정산에 실립니다.`,
    };
  }

  return { willBill: true, note: `${month} 정산에 실립니다.` };
}

/**
 * 금액을 굳혀도 되는가. (2026-08-13 점검에서 찾음)
 *
 * ★ 단가를 안 정한 건이 섞여 있으면 마감하면 안 됩니다.
 *   굳는 순간 그 건은 **0원 줄**이 됩니다 (splitItemLines 의 `?? 0`).
 *   청구서에 0원으로 찍혀 나가고, 한 번 발행하면 되돌릴 수도 없습니다
 *   (canReopenPeriod). 받아야 할 돈이 조용히 사라지는 길입니다.
 *
 * ★ HOME 에는 경고가 있었는데 마감 버튼은 그냥 눌렸습니다.
 *   "단가를 안 정한 N건은 이 금액에 안 들어 있습니다" 를 보고도
 *   마감을 누르면 그대로 넘어갔습니다. 일괄 마감 주석은 이미
 *   "한 곳의 단가가 비어 있다고 마흔아홉 곳이 멈추면 안 됩니다" 라고
 *   적혀 있었습니다 — 막힐 것을 전제한 글인데 막는 코드가 없었습니다.
 *
 * ★ 0원과 미정은 다릅니다.
 *   무상으로 주기로 했으면 단가에 0을 넣습니다. 그건 통과합니다.
 *   막는 것은 **아직 안 정한 것**뿐입니다.
 */
export function canFreezeAmounts(unpricedCount: number): CloseVerdict {
  if (unpricedCount > 0) {
    return {
      ok: false,
      reason:
        `단가를 안 정한 ${unpricedCount}건이 있습니다. ` +
        '그대로 마감하면 0원으로 굳습니다 — 제품 단가를 먼저 채워 주세요',
    };
  }

  return { ok: true };
}

/**
 * 마감을 되돌려도 되는가.
 *
 * ★ 청구서를 뽑기 전까지입니다.
 *   한 번 나간 청구서의 숫자가 나중에 달라지면 신뢰가 무너집니다.
 *   뽑기 전이라면 아직 아무도 못 봤으니 되돌려도 됩니다 —
 *   잘못 눌렀을 때 손쓸 길이 없으면 그게 더 위험합니다.
 */
export function canReopenPeriod(period: {
  closedAt: string | null;
  issuedAt: string | null;
}): CloseVerdict {
  if (!period.closedAt) return { ok: false, reason: '아직 마감하지 않은 기간입니다' };
  if (period.issuedAt) return { ok: false, reason: '청구서를 이미 뽑아 되돌릴 수 없습니다' };

  return { ok: true };
}

// ---------- 무엇을 줄로 남기는가 ----------

export type LineKind = 'base' | 'surcharge' | 'remake_diff' | 'adjustment';

export interface FrozenLine {
  kind: LineKind;
  amount: number;
  reason?: string;
}

/**
 * 보철 한 줄을 정산줄로 폅니다.
 *
 * ★ 치은포셀린을 따로 뗍니다.
 *   합쳐 놓으면 청구서에 '지르코니아 200,000' 한 줄만 남아, 치과가
 *   "왜 이 이는 비싼가" 를 물었을 때 답할 근거가 화면에 없습니다.
 *   붙인 값은 붙인 값대로 보여야 합니다.
 *
 * ★ 단가를 안 정한 줄은 0원짜리 줄로 남깁니다.
 *   빼 버리면 청구서에서 그 보철이 통째로 사라져 아무도 모릅니다.
 *   0원으로 남으면 적어도 '왜 0원이지' 를 묻게 됩니다.
 */
export function splitItemLines(item: BillableItem): FrozenLine[] {
  const lines: FrozenLine[] = [];
  const base = item.isPontic ? item.ponticPrice : item.price;

  lines.push({ kind: 'base', amount: base ?? 0 });

  if (item.hasGingival) {
    lines.push({ kind: 'surcharge', amount: item.pinkPrice ?? 0, reason: '핑크 포셀린' });
  }

  return lines;
}

// ---------- 청구서는 누가 누구에게 ----------
//
// ★ 방향이 반대인 두 청구서가 있습니다 (사용자 확정 2026-08-12).
//     디자인센터 → 치과      만들어 준 값을 받습니다
//     기공소     → 디자인센터  만들어 준 값을 받습니다
//
//   금액은 양쪽 다 디자인센터가 정합니다 —
//   치과 단가도 기공원가도 사용자탭에서 디자인센터가 넣습니다.
//   그래서 계산과 마감은 한 곳에서 하고, **문서의 머리만 방향에 맞춥니다**.
//
// ★ 헷갈리기 쉬운 자리입니다.
//   기공소 정산을 '청구' 로 적으면 디자인센터가 기공소에 돈을 달라는
//   문서가 됩니다. 실제로는 주는 쪽입니다.

export type BillingDirection = 'to_clinic' | 'from_lab';

export interface InvoiceParties {
  /** 청구하는 쪽 (돈을 받는 쪽) */
  from: 'design_center' | 'lab';
  /** 청구받는 쪽 (돈을 내는 쪽) */
  to: 'clinic' | 'design_center';
  direction: BillingDirection;
  /** 문서 이름 */
  title: string;
  /** 금액 칸 이름 */
  amountLabel: string;
}

export function invoicePartiesFor(partyType: 'clinic' | 'lab'): InvoiceParties {
  if (partyType === 'clinic') {
    return {
      from: 'design_center',
      to: 'clinic',
      direction: 'to_clinic',
      title: '청구서',
      amountLabel: '청구 금액',
    };
  }

  // 기공소는 받는 쪽입니다. 디자인센터가 내는 쪽입니다
  return {
    from: 'lab',
    to: 'design_center',
    direction: 'from_lab',
    title: '청구서 (기공료)',
    amountLabel: '지급 금액',
  };
}

/**
 * 인쇄할 때 창 제목으로 걸 이름. (사용자 결정 2026-08-13)
 *
 * ★ 크롬은 'PDF 로 저장' 의 **기본 파일명을 창 제목에서 가져옵니다.**
 *   그대로 두면 거래처마다 `DenFlow.pdf` 가 나와서, 열 개를 뽑으면
 *   `DenFlow (1).pdf` … 가 됩니다. 나중에 누구 것인지 알 수가 없습니다.
 *
 * ★ 파일명에 못 쓰는 글자를 미리 지웁니다.
 *   `/ \ : * ? " < > |` 가 들어가면 저장이 막히거나 이름이 잘립니다.
 *   거래처 이름에 괄호나 점은 흔하니 그대로 두고 이것만 뺍니다.
 */
export function invoiceFileName(
  title: string,
  receiverName: string,
  yearMonth: string,
): string {
  const parts = [title, receiverName, yearMonth]
    .map((part) => part.replace(/[/\\:*?"<>|]/g, '').trim())
    .filter(Boolean);

  return parts.join('_');
}

// ---------- 조정 ----------

/**
 * 손으로 넣는 금액 조정. (몽키스패너)
 *
 * ★ 원금액을 덮어쓰지 않고 차액 한 줄을 덧댑니다.
 *   42번을 50,000 → 30,000 으로 깎았을 때 원금액을 고쳐 버리면
 *   "얼마였는데 왜 깎았나" 가 사라집니다.
 *
 * ★ 사유가 없으면 못 넣습니다.
 *   한 달 뒤에 보면 왜 깎았는지 아무도 기억하지 못합니다.
 *   청구서에 그대로 실리므로 치과가 읽을 말이어야 합니다.
 */
export function checkAdjustment(amount: number, reason: string): CloseVerdict {
  if (!Number.isFinite(amount) || !Number.isInteger(amount)) {
    return { ok: false, reason: '금액은 정수여야 합니다' };
  }
  if (amount === 0) return { ok: false, reason: '0 원은 조정할 것이 없습니다' };
  if (!reason.trim()) return { ok: false, reason: '사유를 적어 주세요' };

  return { ok: true };
}

// ---------- 청구서 세부내역 묶기 ----------
//
// ★ 브릿지는 물리적으로 **하나**입니다 (사용자 제안 2026-08-12).
//   15번 지르코니아 + 16번 폰틱이 이어진 브릿지는 기공소가 한 덩어리로
//   만들고 치과가 한 번에 붙입니다. 청구서에서 두 줄로 갈라 놓으면
//   "이게 따로 만든 두 개인가" 로 읽힙니다.
//
//   값은 유닛(치식)당 매기지만, 그것은 **셈하는 방법**이지 물건의 단위가
//   아닙니다. 문서는 물건 단위로 적고 셈은 안쪽에 보여 줍니다.
//
// ★ 저장은 그대로 치식별입니다.
//   billing_lines 는 한 치아에 한 줄로 굳습니다 — 그것이 근거이고,
//   묶는 것은 읽기 좋으라고 하는 일입니다. 저장까지 묶으면 나중에
//   "16번만 얼마였나" 를 되짚을 수 없습니다.
//
// ★ 작업 화면(정산관리)은 안 묶습니다.
//   거기서는 치식마다 금액을 조정합니다. 묶어 놓으면 어느 이빨을
//   깎는지 고를 수가 없습니다. 문서만 묶습니다.

export interface GroupableItem {
  orderId: string;
  itemId: string;
  toothNumber: number;
  typeCode: string;
  materialCode: string;
  isPontic: boolean;
  label: string;
  amount: number;
  adjustment: number;
  billable: boolean;
}

export interface GroupedLine<T extends GroupableItem> {
  key: string;
  /** 이 묶음에 든 치식들. 브릿지면 이어진 순서입니다 */
  teeth: number[];
  /** 화면에 찍는 이름 */
  label: string;
  /** 몇 유닛인가 */
  count: number;
  amount: number;
  adjustment: number;
  isBridge: boolean;
  /** 묶음의 첫 줄. 환자·날짜처럼 묶어도 같은 값을 여기서 꺼냅니다 */
  first: T;
  items: T[];
}

/**
 * 청구서 세부내역을 묶습니다.
 *
 *   브릿지          한 줄 — 'Zir-Cr 브릿지 3본 (폰틱 1)' · 치식 15-16-17
 *   그 밖의 낱개    같은 주문·같은 제품끼리 한 줄 — 치식 16, 26, 36
 *
 * ★ 브릿지 여부는 저장된 것을 씁니다 (bridgeOf).
 *   여기서 다시 계산하면 사용자가 손으로 끊어 둔 연결을 도로 이어 버립니다.
 */
export function groupInvoiceLines<T extends GroupableItem>(
  items: T[],
  bridgeOf: (itemId: string) => string | null,
): GroupedLine<T>[] {
  const groups = new Map<string, GroupedLine<T>>();

  for (const item of items) {
    const bridgeId = bridgeOf(item.itemId);

    // 청구하지 않는 줄(리메이크)은 섞지 않습니다 — 0원이 낱개 금액에 묻힙니다
    const key = bridgeId
      ? `b:${bridgeId}`
      : `i:${item.orderId}|${item.typeCode}|${item.materialCode}|${item.isPontic}|${item.billable}`;

    const found = groups.get(key);

    if (found) {
      found.teeth.push(item.toothNumber);
      found.count += 1;
      found.amount += item.amount;
      found.adjustment += item.adjustment;
      found.items.push(item);
      continue;
    }

    groups.set(key, {
      key,
      teeth: [item.toothNumber],
      label: item.label,
      count: 1,
      amount: item.amount,
      adjustment: item.adjustment,
      isBridge: Boolean(bridgeId),
      first: item,
      items: [item],
    });
  }

  for (const group of groups.values()) {
    group.teeth.sort((a, b) => a - b);
    if (group.isBridge) group.label = bridgeLabel(group.items);
  }

  return [...groups.values()];
}

/** 'Zir-Cr 브릿지 3본 (폰틱 1)' — 몇 본이고 그중 폰틱이 몇인지 */
function bridgeLabel(items: GroupableItem[]): string {
  const base = items.find((i) => !i.isPontic)?.label ?? items[0].label;
  const pontics = items.filter((i) => i.isPontic).length;

  const name = base.replace(/\s*\(Pontic\)\s*$/, '');
  const tail = pontics > 0 ? ` (폰틱 ${pontics})` : '';

  return `${name} 브릿지 ${items.length}본${tail}`;
}

/** '15-16-17' (브릿지는 이어서) 또는 '16, 26, 36' */
export function formatTeeth(teeth: number[], isBridge: boolean): string {
  return teeth.join(isBridge ? '-' : ', ');
}

// ---------- 단가를 바꾸면 어디부터 적용되는가 ----------
//
// 사용자 질문 2026-08-13 — "단가를 중간에 바꾸면 그 시점부터인가,
// 그 달부터인가?" → 결정 2026-10-08 — **바꾼 날부터**입니다.
//
// ★ 2026-10-08 전까지는 **둘 다 아니었습니다.** 정산이 단가표를 볼 때마다
//   다시 읽어서, 10월 8일에 값을 올리면 10월 1일에 이미 배송된 건까지
//   그 값이 됐습니다 (메이트 치과에서 실제로 났습니다). 마감한 달만
//   안전했습니다 — billing_lines 에 굳어 있어서요.
//
// ★ 이제 바뀐 날을 같이 남기고(product_price_history), 정산은 그 건의
//   **배송일**에 유효했던 값을 고릅니다. 흔들릴 것이 없으니 경고할 것도
//   없습니다 — 대신 **어느 날부터 적용되는지**를 적습니다.
//
//   그래서 전에 있던 '흔들리는 달·건수' 세기(getRepriceImpact)는
//   걷어냈습니다. 세어도 흔들리지 않습니다.

/**
 * 단가 화면에 띄울 말. 언제부터 적용되는지 알려 줍니다.
 *
 * ★ **바꾼 날 배송되는 건부터**입니다 (그 날 포함). 이미 나간 건은
 *   그때 값 그대로입니다 — 이용약관에 적어 둔 약속과 같습니다.
 */
export function repriceNotice(today: string): string {
  return (
    `지금 저장하면 ${today} 부터 배송되는 건에 적용됩니다. ` +
    '이미 배송된 건의 금액은 바뀌지 않습니다.'
  );
}

// ---------- 정산에 세울 거래처 ----------
//
// ★ 거래중지된 곳은 셀렉박스에서 뺍니다 (사용자 요청 2026-08-17).
//   끊긴 치과가 목록에 그대로 남아 있으면, 달마다 그 이름들을 지나쳐야
//   합니다. 해가 갈수록 고를 것은 그대로인데 목록만 길어집니다.
//
// ★ 그런데 **정산이 남은 곳은 반드시 남깁니다.**
//   끊기 직전에 나간 물건은 청구해야 하고, 나간 청구서는 입금까지
//   봐야 합니다. 여기서 감추면 그 돈은 화면에서 사라집니다 —
//   목록이 깔끔해지는 대가로 받을 돈을 잃는 셈입니다.
//   '남았는가' 를 세는 것은 repositories/billing 의 listUnsettledParties.
//
// ★ 지금 보고 있는 곳도 남깁니다.
//   주소로 바로 들어왔거나(즐겨찾기·링크) 방금 정산을 끝낸 순간에도
//   셀렉박스는 그 이름을 보여 줘야 합니다. 안 그러면 화면에는 그 거래처
//   내역이 떠 있는데 위 칸만 '선택해 주세요' 로 비어 앞뒤가 안 맞습니다.

export interface SettlementParty {
  id: string;
  /** organizations.status 가 active 인가 */
  isActive: boolean;
}

/**
 * 정산 셀렉박스에 세울 거래처만 남깁니다. 차례는 그대로 둡니다.
 *
 * @param unsettled 정산이 아직 안 끝난 거래처 id
 * @param selectedId 지금 보고 있는 거래처. 없으면 null
 */
export function settlementParties<T extends SettlementParty>(
  parties: T[],
  unsettled: ReadonlySet<string>,
  selectedId: string | null = null,
): T[] {
  return parties.filter(
    (party) => party.isActive || unsettled.has(party.id) || party.id === selectedId,
  );
}

// ---------- 청구서의 상세 주문 내역 — 주문마다 한 덩어리 (2026-12-09) ----------
//
// ★ 전에는 묶음 줄을 한 표에 죽 늘어놓았습니다. 한 환자의 보철이 두 줄이면 환자 이름과
//   날짜가 두 번 찍혔고, 받는 쪽은 "이 환자 것이 얼마인가" 를 눈으로 더해야 했습니다.
// ★ 주문마다 덩어리로 묶고 덩어리의 합을 냅니다. 묶는 것은 읽기용 — 저장은 그대로입니다.

export interface InvoiceOrderBlock<L> {
  orderId: string;
  lines: L[];
  /** 이 주문의 합 (조정 포함). 재제작은 0 */
  amount: number;
}

/** 처음 나온 순서를 지킵니다 — 위에서 정한 차례(접수일 순)를 여기서 다시 섞지 않습니다 */
export function groupLinesByOrder<
  L extends { first: { orderId: string }; amount: number; adjustment: number },
>(
  lines: L[],
): InvoiceOrderBlock<L>[] {
  const blocks = new Map<string, InvoiceOrderBlock<L>>();

  for (const line of lines) {
    const id = line.first.orderId;
    const block = blocks.get(id) ?? { orderId: id, lines: [], amount: 0 };
    block.lines.push(line);
    // ★ 줄의 amount 는 조정 전입니다 — 덩어리의 합은 실제로 청구되는 값이어야 합니다
    block.amount += line.amount + line.adjustment;
    blocks.set(id, block);
  }

  return [...blocks.values()];
}
