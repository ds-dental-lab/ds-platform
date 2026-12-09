// =========================================================
// 놓을 위치: src/server/domain/pickup/index.ts
//
// 수거요청이 HOME 목록에 언제까지 남아 있는가. (사용자 결정 2026-08-13)
//   "수거요청 리스트 클릭시 해당 정보를 확인하고 '배송' 상태 전까지는
//    리스트 업이 유지되어있으면 해"
//
// ★ 전에는 기공소가 '수거완료' 를 누르는 순간 목록에서 사라졌습니다.
//   그런데 물건을 받아 온 것과 일이 끝난 것은 다릅니다. 치과 쪽에서는
//   "우리 보철물 가져갔나?" 를 확인할 길이 사라지고, 디자인센터는
//   그 건이 지금 어디쯤인지 이 카드에서 놓칩니다.
//   **물건이 나가는 순간(배송)까지** 남겨 두면 셋 다 같은 것을 봅니다.
//
// ★ 그래서 상태 글자가 함께 필요합니다.
//   남아 있기만 하고 '수거대기' 인지 '수거완료' 인지 모르면, 목록이
//   "아직 안 가져갔다" 는 거짓말을 합니다.
// =========================================================

import type { OrderStatus } from '../order-status';
import { addDays, getWeekday, todayInKst, WEEKDAY_LABEL, type IsoDate } from '../week';

/** 여기까지 오면 물건이 이미 나갔습니다 — 수거는 끝난 이야기입니다 */
const SHIPPED: OrderStatus[] = ['shipping', 'completed', 'cancelled'];

/** 더 이상 기다릴 것이 없는 수거 */
const CLOSED_PICKUP = ['cancelled'];

/**
 * 이 수거요청을 HOME 수거요청 카드에 세울 것인가.
 *
 * @param pickupStatus open · assigned · done · cancelled
 * @param orderStatus  딸린 주문의 상태. 주문 없이 만든 수거면 null
 */
export function pickupStillListed(
  pickupStatus: string,
  orderStatus: OrderStatus | null,
): boolean {
  if (CLOSED_PICKUP.includes(pickupStatus)) return false;

  /*
    ★ 주문이 없는 수거는 기준으로 삼을 단계가 없습니다.
      (모델·인상체만 따로 가져가는 경우) 그때는 예전 규칙 그대로
      '아직 안 가져간 것' 까지만 셉니다.
  */
  if (orderStatus === null) return pickupStatus === 'open' || pickupStatus === 'assigned';

  return !SHIPPED.includes(orderStatus);
}

/**
 * 아직 물건이 안 넘어온 상태들.
 *
 * ★ `open` 만 세면 안 됩니다. `assigned` 는 기공소가 택배사에 접수만
 *   해 둔 것이라 **물건은 아직 치과에 있습니다.** 이 목록을 쓰는 곳이
 *   셋인데(수거완료 버튼·제작 시작 차단·남은 수거 세기) 한 곳만
 *   빠뜨려도 물건 없이 제작이 시작됩니다.
 */
export const PENDING_PICKUP: readonly string[] = ['open', 'assigned'];

/** 아직 물건을 안 가져갔는가 — 카드에서 눈에 띄게 할지 정합니다 */
export function pickupWaiting(pickupStatus: string): boolean {
  return PENDING_PICKUP.includes(pickupStatus);
}

// ---------- 누가 수거완료를 누르는가 (사용자 지적 2026-08-13) ----------

/**
 * '수거완료' 를 누를 수 있는가.
 *
 * ★ **조직의 종류가 아니라 이 주문에서 맡은 자리**로 정합니다.
 *   전에는 `orgType === 'lab'` 로 봤습니다. 그런데 자사 제작이면
 *   디자인센터가 기공소 자리를 겸합니다 — 물건은 디자인센터가
 *   받는데 계정 종류가 'design_center' 라서 **아무도 못 눌렀습니다.**
 *   수거가 안 닫히면 제작 시작도 막히므로, 그 주문은 그대로 굳습니다.
 *
 * ★ 치과는 절대 못 누릅니다.
 *   물건을 **보내는** 쪽입니다. 받았다고 말할 수 있는 사람은 받은
 *   사람뿐입니다. 보내는 쪽이 도착을 선언하면 그 기록은 아무 값이
 *   없습니다. 치과에는 지금 어디쯤인지만 보여 줍니다.
 *
 * ★ 아직 기공소가 안 정해진 수거는 아무도 못 누릅니다.
 *   labOrgId 가 비어 있으면 받을 사람이 정해지지 않았다는 뜻입니다
 *   (아날로그 주문이 접수되자마자 만들어지는 경우). 배정되면
 *   pickup_fill_lab 트리거가 채우고, 그때부터 눌립니다.
 */
export function canCompletePickup(args: {
  /** 지금 보고 있는 사람의 조직 */
  viewerOrgId: string | null;
  /** 이 수거를 맡은 기공소 */
  labOrgId: string | null;
  /** 수거 상태 — 이미 닫힌 것은 다시 못 누릅니다 */
  pickupStatus: string;
}): boolean {
  if (!args.viewerOrgId || !args.labOrgId) return false;
  if (!pickupWaiting(args.pickupStatus)) return false;

  return args.viewerOrgId === args.labOrgId;
}

// ---------- 수거 요청 — 치과가 누르고, 센터가 업체를 부른다 (2026-12-09) ----------
//
// ★★ **왜** — 수거는 치과기공물 전문 배송 업체가 다닙니다. 치과는 그 업체에 직접 신청하지
//   못하고 센터를 거칩니다 (사용자: "치과는 바로 못하고 날 거쳐가야 하니 나한테 신호를 주는 화면").
//   그래서 단계가 셋입니다.
//
//     open      수거대기     치과가 요청했고(또는 주문에 딸려 섰고) 센터가 아직 업체를 안 불렀다
//     assigned  업체 신청함  센터가 업체 앱에 신청했다 — **물건은 아직 치과에 있다**
//     done      수거완료     받은 쪽이 물건을 받아 봤다
//
// ★ 나중에 업체와 연동하면 open → assigned 가 자동이 됩니다. 단계 이름은 그대로 둡니다.
// ★ 문은 DB 에도 있습니다 (20261209120000_pickup_request_signal.sql 의 pickup_guard).
//   여기는 화면이 단추를 보일지와, 서비스가 먼저 거절할 말을 정합니다.

/** 치과가 적는 메모의 상한 — 업체에 불러 줄 한두 줄이면 됩니다 */
export const PICKUP_MEMO_MAX = 200;

/** 눌러서 넣는 글. 치과가 매번 같은 말을 치지 않게 합니다 */
export const PICKUP_PHRASES: readonly string[] = [
  '모델도 같이 보냅니다',
  '점심시간(1시~2시)은 피해 주세요',
  '급한 건입니다',
];

/**
 * 어디서 가져가는가 (사용자 2026-12-09 — "보통 새벽 아침에 수거해 가거든 · 디폴트는 보관함").
 *
 * ★ 기사는 대개 치과 문 열기 전에 옵니다. 그래서 **보관함이 기본**입니다.
 *   데스크는 진료 시간에 사람이 건네야 할 때만 고릅니다.
 * ★ 표에 칸을 새로 만들지 않고 **메모 맨 앞에 붙입니다** — 센터가 복사해 업체 앱에 넣는 글에
 *   그대로 들어가야 하는 말이라, 메모와 한 덩어리인 편이 맞습니다.
 */
export type PickupPlace = 'box' | 'desk';

export const PICKUP_PLACE_DEFAULT: PickupPlace = 'box';

export const PICKUP_PLACES: readonly { key: PickupPlace; label: string; guide: string; memo: string }[] = [
  { key: 'box', label: '보관함에 넣어 둘게요', guide: '보관함에 넣어 주세요.', memo: '보관함 수거' },
  { key: 'desk', label: '데스크로 방문해 주세요', guide: '데스크에 맡겨 주세요.', memo: '데스크 방문' },
];

export function isPickupPlace(value: unknown): value is PickupPlace {
  return value === 'box' || value === 'desk';
}

/** 장소를 메모 앞에 붙인 한 줄 — '보관함 수거 · 급한 건입니다' */
export function pickupMemoWithPlace(place: PickupPlace, rawMemo: string): string {
  const head = PICKUP_PLACES.find((p) => p.key === place)?.memo ?? '';
  const memo = cleanPickupMemo(rawMemo);
  return (memo ? `${head} · ${memo}` : head).slice(0, PICKUP_MEMO_MAX + 12);
}

export function cleanPickupMemo(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, PICKUP_MEMO_MAX);
}

/** 센터가 '업체 신청함' 을 누를 수 있는가 — 수거대기일 때만 */
export function canBookPickup(args: { viewerOrgType: string | null; pickupStatus: string }): boolean {
  return args.viewerOrgType === 'design_center' && args.pickupStatus === 'open';
}

/** 센터가 '업체 신청함' 을 되돌릴 수 있는가 — 잘못 눌렀을 때 */
export function canUnbookPickup(args: { viewerOrgType: string | null; pickupStatus: string }): boolean {
  return args.viewerOrgType === 'design_center' && args.pickupStatus === 'assigned';
}

/**
 * 치과가 취소할 수 있는가.
 *
 * ★ **주문 없이 낸 것**만, **수거대기**일 때만.
 *   주문에 딸린 수거는 그 주문이 임프레션을 기다린다는 뜻이라 지우면 제작이 물건 없이 풀립니다.
 *   업체를 이미 부른 뒤에는 기사가 오고 있습니다 — 그때는 대화로 알립니다.
 */
export function canCancelPickup(args: {
  viewerOrgId: string | null;
  clinicOrgId: string;
  orderId: string | null;
  pickupStatus: string;
}): boolean {
  if (!args.viewerOrgId || args.viewerOrgId !== args.clinicOrgId) return false;
  return args.orderId === null && args.pickupStatus === 'open';
}

export interface BoardPickup {
  status: string;
  createdAt: string;
}

/**
 * 센터 수거 화면의 순서 — **불러야 할 것(수거대기)이 위**, 그 안에서는 먼저 온 것부터.
 * 업체를 부른 것은 아래에서 기다립니다.
 */
export function sortPickupBoard<T extends BoardPickup>(rows: T[]): T[] {
  const rank = (s: string) => (s === 'open' ? 0 : 1);
  return [...rows].sort((a, b) => rank(a.status) - rank(b.status) || a.createdAt.localeCompare(b.createdAt));
}

/**
 * 업체 앱에 붙여 넣을 한 덩어리 — 가져올 곳과 가져다줄 곳.
 *
 * ★ 받는 곳이 있으면 둘을 갈라 적습니다 (2026-12-09). 리페어는 만든 곳으로 돌아가야 해서
 *   도착지가 없으면 신청을 끝낼 수 없습니다.
 */
export function pickupClipboard(row: {
  clinicName: string;
  address: string | null;
  tel: string | null;
  memo: string | null;
  destName?: string | null;
  destAddress?: string | null;
  destTel?: string | null;
}): string {
  const lines = (values: (string | null | undefined)[]) =>
    values.filter((v): v is string => Boolean(v && v.trim()));

  const from = lines([row.clinicName, row.address, row.tel, row.memo]);
  const to = lines([row.destName, row.destAddress, row.destTel]);

  if (to.length === 0) return from.join('\n');
  return ['[보내는 곳]', ...from, '', '[받는 곳]', ...to].join('\n');
}

/**
 * 같은 치과에 대기 중인 수거가 몇 건인가 — 기사를 두 번 부르지 않게.
 * ★ 리페어 수거가 서 있는데 치과가 직접 요청도 누르면 카드가 둘이 됩니다. 묶어서 한 번에 부릅니다.
 */
export function pendingByClinic(rows: { clinicOrgId: string }[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const row of rows) count.set(row.clinicOrgId, (count.get(row.clinicOrgId) ?? 0) + 1);
  return count;
}

/** 센터 폰에 뜨는 푸시 — 누르면 수거 화면으로 */
export function pickupPush(input: { clinicName: string; memo: string }): {
  title: string;
  body: string;
  link: string;
  tag: string;
} {
  return {
    title: '수거 요청이 들어왔습니다',
    body: input.memo ? `${input.clinicName} · ${input.memo}` : input.clinicName,
    link: '/m/pickups',
    tag: 'pickup-requested',
  };
}

// ---------- 치과에 알리는 수거 시점 ----------

/**
 * ★ 수거를 요청하면 **다음날 오전**에 배송 업체가 치과로 갑니다
 *   (사용자 확인 2026-12-09 — "문구대로 … 다음날 오전에 배송업체가 치과로 방문").
 *   리페어 창과 수거 요청 창이 같은 글을 씁니다.
 */
export const PICKUP_NOTICE = '공휴일 및 일요일을 제외한 다음날 오전에 수거 합니다';

// ---------- 같은 보철의 리페어를 두 번 넣지 않게 (2026-12-09) ----------

/** 아직 돌려보내기 전인 리페어 — 이 단계에서 같은 치아를 또 넣으면 중복입니다 */
const REPAIR_RUNNING: readonly string[] = ['production_wait', 'production'];

/**
 * 고른 치아 가운데 이미 진행 중인 리페어와 겹치는 것.
 *
 * ★ **겹치는 치아가 있을 때만** 막습니다. 같은 주문의 다른 치아는 따로 넣을 수 있어야 합니다.
 * ★ 배송·완료된 리페어는 안 봅니다 — 고쳐서 보냈는데 또 문제가 생기면 다시 넣는 것이 맞습니다.
 */
export function repairAlreadyRunning(
  teeth: number[],
  existing: { orderNo: string; status: string; teeth: number[] }[],
): { orderNo: string; teeth: number[] } | null {
  for (const repair of existing) {
    if (!REPAIR_RUNNING.includes(repair.status)) continue;

    const overlap = teeth.filter((t) => repair.teeth.includes(t)).sort((a, b) => a - b);
    if (overlap.length > 0) return { orderNo: repair.orderNo, teeth: [...new Set(overlap)] };
  }
  return null;
}

// ---------- 방문 예정일 (2026-12-09 — 사용자 "요청일 표시") ----------

/**
 * 요청한 날의 **다음날**, 일요일과 공휴일은 건너뜁니다 — PICKUP_NOTICE 의 글을 날짜로 옮긴 것입니다.
 *
 * ★ 요청 시각은 안 봅니다. 밤 11시에 눌러도 다음날 오전입니다 (사용자 확인: "수거요청 시 다음날 오전").
 * ★ 날짜는 한국 시간으로 자릅니다 — 서버는 UTC 라 그대로 자르면 아침 9시 전 요청이 하루 밀립니다.
 * ★ 셈한 값입니다, 저장한 값이 아닙니다. 업체와 연동하면 그쪽이 준 날짜로 바꿉니다.
 */
export function pickupVisitDate(createdAt: string, holidays: Record<string, string>): IsoDate {
  let day = addDays(todayInKst(new Date(createdAt)), 1);
  // 연휴가 아무리 길어도 끝납니다 — 그래도 표가 틀어졌을 때 멈추지 않게 한도를 둡니다
  for (let i = 0; i < 30 && (getWeekday(day) === 0 || holidays[day]); i += 1) day = addDays(day, 1);
  return day;
}

/** '12.10 (수) 오전' */
export function pickupVisitLabel(date: IsoDate): string {
  return `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))} (${WEEKDAY_LABEL[getWeekday(date)]}) 오전`;
}

// ---------- 거절 (2026-12-09 — 사용자 "거절 버튼") ----------

/**
 * ★ **치과가 직접 낸 요청만, 수거대기일 때만** 거절합니다.
 *     주문에 딸린 수거  거절하면 "물건 받기 전 제작 금지" 잠금이 풀립니다 — 주문 쪽에서 다룰 일입니다.
 *     업체 신청함       이미 기사를 불렀습니다. 되돌리기를 먼저 누르게 합니다 — 업체에도 취소해야 하니까요.
 * ★ **사유는 꼭 적습니다.** 치과는 왜 안 오는지 알아야 다음에 무엇을 할지 정합니다.
 */
export function canRejectPickup(args: {
  viewerOrgType: string | null;
  orderId: string | null;
  pickupStatus: string;
}): boolean {
  return args.viewerOrgType === 'design_center' && args.orderId === null && args.pickupStatus === 'open';
}

export const PICKUP_REJECT_MAX = 100;

/** 눌러서 넣는 사유 */
export const PICKUP_REJECT_REASONS: readonly string[] = [
  '이미 다른 건으로 방문이 잡혀 있습니다',
  '중복 요청입니다',
  '오늘은 접수가 마감되었습니다',
  '전화로 다시 안내드리겠습니다',
];

export function cleanRejectReason(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, PICKUP_REJECT_MAX);
}

/** 치과의 종과 폰에 뜨는 글 */
export function pickupRejectedNotice(reason: string): { title: string; body: string; link: string; tag: string } {
  return {
    title: '수거 요청을 접수하지 못했습니다',
    body: `사유: ${reason}\n필요하시면 수거 요청을 다시 눌러 주세요.`,
    link: '/clinic',
    tag: 'pickup-rejected',
  };
}

// ---------- 수거 요청 창의 첫 물음 — 둘 중 하나 (2026-12-09) ----------

/**
 * ★ **크게 둘**입니다 (사용자: "눌렀을 때 딱 두 가지 큰 화면 · 셋으로 나누니까 복잡해").
 *   증상을 컨택·교합·그 밖으로 갈랐다가 되돌렸습니다 — 무엇이 문제인지는 리페어 창이 이미 묻습니다.
 *     repair  보철물 수정 — 주문을 고르고 리페어 창으로
 *     etc     그 밖의 것 — 주문 없는 수거 요청
 * ★ 단추를 따로 늘리지 않습니다. 치과 첫 화면에는 「수거 요청」 하나만 둡니다.
 */
export type PickupReason = 'repair' | 'etc';

export const PICKUP_REASONS: readonly { key: PickupReason; label: string; sub: string }[] = [
  { key: 'repair', label: '보철물 수정', sub: '컨택 · 교합 조정' },
  // ★ '모델 · 인상체' 라고만 적으면 헷갈립니다 — 수정할 때도 인상체를 같이 보냅니다 (사용자 2026-12-09).
  //   그래서 **새로 맡기는 것**임을 적습니다.
  { key: 'etc', label: '그 밖의 수거', sub: '새로 맡길 인상체 · 모델' },
];
