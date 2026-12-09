// =========================================================
// 놓을 위치: src/server/actions/pickup.ts
//
// 수거 처리 창구. 검증은 서비스 계층에서 합니다.
// =========================================================

'use server';

import { isPickupPlace } from '@/server/domain/pickup';

import { revalidatePath } from 'next/cache';
import {
  cancelPickupRequest,
  completePickup,
  rejectPickupRequest,
  requestPickup,
  setPickupBooked,
  type PickupActionResult,
  type PickupResult,
} from '@/server/services/pickup';

export async function submitPickupComplete(pickupId: string): Promise<PickupResult> {
  const result = await completePickup(pickupId);

  if (result.ok) {
    // 상태까지 넘어갔을 수 있으므로 세 섹터를 모두 다시 그립니다
    revalidatePath('/clinic/orders', 'layout');
    revalidatePath('/design/orders', 'layout');
    revalidatePath('/lab/orders', 'layout');
  }

  return result;
}

// ---------- 수거 요청 (2026-12-09) ----------

function refreshPickupScreens() {
  revalidatePath('/clinic');
  revalidatePath('/design');
  revalidatePath('/design/pickups');
  revalidatePath('/m/pickups');
  revalidatePath('/m');
}

/** 치과: 수거 요청 */
export async function submitPickupRequest(place: string, memo: string): Promise<PickupActionResult> {
  if (!isPickupPlace(place)) return { ok: false, error: '수거 장소를 다시 골라 주세요' };
  if (typeof memo !== 'string') return { ok: false, error: '메모를 다시 적어 주세요' };

  const result = await requestPickup(place, memo);
  if (result.ok) refreshPickupScreens();
  return result;
}

/** 치과: 수거 요청 취소 */
export async function submitPickupCancel(pickupId: string): Promise<PickupActionResult> {
  if (typeof pickupId !== 'string' || pickupId.length > 64) return { ok: false, error: '잘못된 요청입니다' };

  const result = await cancelPickupRequest(pickupId);
  if (result.ok) refreshPickupScreens();
  return result;
}

/** 센터: 업체 신청함 / 되돌리기 */
export async function submitPickupBooked(pickupId: string, booked: boolean): Promise<PickupActionResult> {
  if (typeof pickupId !== 'string' || pickupId.length > 64) return { ok: false, error: '잘못된 요청입니다' };

  const result = await setPickupBooked(pickupId, booked === true);
  if (result.ok) refreshPickupScreens();
  return result;
}

/** 센터: 치과의 수거 요청 거절 — 사유는 치과에 그대로 갑니다 */
export async function submitPickupReject(pickupId: string, reason: string): Promise<PickupActionResult> {
  if (typeof pickupId !== 'string' || pickupId.length > 64) return { ok: false, error: '잘못된 요청입니다' };
  if (typeof reason !== 'string') return { ok: false, error: '사유를 다시 적어 주세요' };

  const result = await rejectPickupRequest(pickupId, reason);
  if (result.ok) refreshPickupScreens();
  return result;
}
