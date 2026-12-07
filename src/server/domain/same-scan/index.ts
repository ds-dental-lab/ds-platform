// =========================================================
// 놓을 위치: src/server/domain/same-scan/index.ts
//
// 같은 스캔으로 같은 것을 두 번 주문하는 것을 가려냅니다 (사용자 결정 2026-12-07).
//
// ★ 왜: 치과가 스캐너에서 케이스를 '복제' 해 두 번 보내면 주문이 둘이 됩니다.
//   둘 다 완료까지 가면 정산에 두 건으로 잡힙니다 (12월 2일·12월 7일 실제로 있었음).
//
// ★ 무엇이 '같은 주문' 인가 — 둘 다 맞아야 합니다.
//     ① 스캔이 같다   : 스캔 파일의 바이트 크기가 짝이 맞는다
//     ② 같은 것을 시킨다: 같은 치아에 같은 제품이 하나라도 겹친다
//   스캔만 같고 치아나 제품이 다르면 막지 않습니다 — 같은 스캔으로 다른 치아를
//   따로 넣거나, 모델리스와 임시치아를 따로 넣는 것은 정상입니다.
//
// ★ 이름은 보지 않습니다. 복제본은 이름이 다릅니다 ('… - 복제').
// ★ 내용 지문(저장소 eTag)은 올린 뒤에야 생깁니다. 막는 것은 올리기 전이어야
//   하므로 크기로 가립니다. MB 단위 파일 여럿의 크기가 바이트까지 전부 같은
//   우연은 사실상 없습니다.
// =========================================================

/** 며칠 안의 주문과 견줄까 */
export const SAME_SCAN_DAYS = 30;

/** 파일이 하나뿐일 때는 이보다 커야 견줍니다 — 작은 파일 하나는 우연히 같을 수 있습니다 */
export const SINGLE_FILE_MIN_BYTES = 100_000;

export interface ScanOrderShape {
  /** 스캔 파일들의 바이트 크기. 모르는 것(null·0)은 빼고 넘깁니다 */
  scanSizes: number[];
  /** 치아와 제품 */
  items: { tooth: number; typeCode: string }[];
}

export interface ExistingScanOrder extends ScanOrderShape {
  orderNo: string;
}

/** 쓸 수 있는 크기만 남깁니다 */
export function usableSizes(sizes: (number | null | undefined)[]): number[] {
  return sizes.filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s > 0);
}

/**
 * 두 스캔이 같은가.
 *
 * ★ 개수가 달라도 됩니다 — 한쪽이 다른 쪽에 **통째로 들어 있으면** 같다고 봅니다.
 *   (같은 케이스를 다시 내보내며 파일 하나가 더 붙는 일이 있습니다.)
 *   다만 겹치는 것이 둘 이상이어야 합니다. 하나뿐이면 크기가 충분히 커야 합니다.
 */
export function sameScan(a: number[], b: number[]): boolean {
  if (a.length === 0 || b.length === 0) return false;

  const [small, large] = a.length <= b.length ? [a, b] : [b, a];

  // 여러 번 나오는 크기도 셉니다 (같은 크기 파일 둘)
  const left = new Map<number, number>();
  for (const s of large) left.set(s, (left.get(s) ?? 0) + 1);

  for (const s of small) {
    const n = left.get(s) ?? 0;
    if (n === 0) return false;
    left.set(s, n - 1);
  }

  if (small.length >= 2) return true;
  return small[0] >= SINGLE_FILE_MIN_BYTES;
}

/** 같은 치아에 같은 제품이 하나라도 겹치는가 */
export function sameItem(
  a: { tooth: number; typeCode: string }[],
  b: { tooth: number; typeCode: string }[],
): boolean {
  const keys = new Set(a.map((i) => `${i.tooth}:${i.typeCode}`));
  return b.some((i) => keys.has(`${i.tooth}:${i.typeCode}`));
}

/**
 * 지금 넣으려는 주문과 같은 주문을 찾습니다. 없으면 null.
 * 여럿이면 목록의 첫 번째 — 부르는 쪽이 최근 것부터 넘깁니다.
 */
export function findSameScanOrder(
  mine: ScanOrderShape,
  existing: ExistingScanOrder[],
): ExistingScanOrder | null {
  for (const order of existing) {
    if (sameScan(mine.scanSizes, order.scanSizes) && sameItem(mine.items, order.items)) {
      return order;
    }
  }
  return null;
}

/** 치과에 보여 주는 말 */
export function sameScanMessage(orderNo: string): string {
  return (
    `같은 스캔으로 같은 치아를 이미 주문했습니다 (${orderNo}). ` +
    '두 번 접수되지 않게 막았습니다. 다시 만들어야 하면 그 주문에서 리메이크를 요청하고, ' +
    '일부러 하나 더 넣는 것이면 디자인센터에 알려 주세요.'
  );
}
