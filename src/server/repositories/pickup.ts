// =========================================================
// 놓을 위치: src/server/repositories/pickup.ts
//
// 수거요청 읽기. (설계서 §4.6 pickup_requests)
// RLS 가 요청한 치과 · 처리할 기공소 · 거래 디자인센터만 통과시킵니다.
//
// 표시용 라벨은 lib/format/pickup 에 있습니다 —
// 클라이언트 컴포넌트가 그 값을 쓰기 때문입니다.
// =========================================================

import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { PickupRequestRow } from '@/lib/format/pickup';
import { getHolidayMap } from '@/server/repositories/holiday';
import { pickupVisitDate } from '@/server/domain/pickup';

export type { PickupRequestRow };

/** 이 주문에 딸린 수거요청 */
export async function listPickupsForOrder(orderId: string): Promise<PickupRequestRow[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('pickup_requests')
    .select('id, kind, status, memo, created_at, order_id')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data as PickupRequestRow[];
}

/** 기공소 HOME 의 '수거대기' 카운트 (설계서 §4.6) */
export async function countOpenPickups(): Promise<number> {
  const supabase = await createClient();

  const { count } = await supabase
    .from('pickup_requests')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open');

  return count ?? 0;
}

// ---------- 센터의 수거 화면 (2026-12-09) ----------

export interface PickupBoardRow {
  id: string;
  kind: string;
  status: string;
  memo: string | null;
  createdAt: string;
  orderId: string | null;
  orderNo: string | null;
  patientLabel: string | null;
  clinicOrgId: string;
  /** 물건을 받는 곳 — 수거완료를 누를 수 있는 쪽 */
  labOrgId: string | null;
  clinicName: string;
  /** 업체 앱에 불러 줄 것 */
  address: string | null;
  tel: string | null;
  /**
   * 물건이 갈 곳 — 업체 앱의 도착지 (2026-12-09).
   * ★ 리페어는 만든 곳으로 돌아갑니다. 이게 없으면 도착지를 따로 찾아야 했습니다.
   * ★ 아직 안 정해졌으면 null — 화면이 '받는 곳 미정' 이라고 적습니다.
   */
  destName: string | null;
  destAddress: string | null;
  destTel: string | null;
  /** 방문 예정일 — 요청 다음날, 일요일·공휴일 건너뜀 (셈한 값) */
  visitDate: string;
}

/**
 * 아직 물건을 안 가져온 수거 — 수거대기와 업체 신청함.
 *
 * ★ RLS 가 거릅니다 — 센터는 거래 치과의 것만 봅니다.
 * ★ 지운 주문에 딸린 것은 세우지 않습니다 (HOME 과 같은 규칙).
 */
export async function listPickupBoard(): Promise<PickupBoardRow[]> {
  const holidays = await getHolidayMap();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('pickup_requests')
    .select(
      'id, kind, status, memo, created_at, order_id, clinic_org_id, lab_org_id, ' +
        'clinic:organizations!pickup_requests_clinic_org_id_fkey(name, address, tel), ' +
        'dest:organizations!pickup_requests_lab_org_id_fkey(name, address, tel), ' +
        'order:orders(order_no, patient_label, deleted_at)',
    )
    .in('status', ['open', 'assigned'])
    .order('created_at', { ascending: true })
    .limit(200);

  if (error) {
    console.error('[pickup] 수거 목록을 못 읽었습니다', error);
    return [];
  }

  type Raw = {
    id: string;
    kind: string;
    status: string;
    memo: string | null;
    created_at: string;
    order_id: string | null;
    clinic_org_id: string;
    lab_org_id: string | null;
    clinic: { name: string; address: string | null; tel: string | null } | null;
    dest: { name: string; address: string | null; tel: string | null } | null;
    order: { order_no: string; patient_label: string | null; deleted_at: string | null } | null;
  };

  return ((data ?? []) as unknown as Raw[])
    .filter((r) => r.order_id === null || (r.order !== null && !r.order.deleted_at))
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      memo: r.memo,
      createdAt: r.created_at,
      visitDate: pickupVisitDate(r.created_at, holidays),
      orderId: r.order_id,
      orderNo: r.order?.order_no ?? null,
      patientLabel: r.order?.patient_label ?? null,
      clinicOrgId: r.clinic_org_id,
      labOrgId: r.lab_org_id,
      clinicName: r.clinic?.name ?? '',
      address: r.clinic?.address ?? null,
      tel: r.clinic?.tel ?? null,
      destName: r.dest?.name ?? null,
      destAddress: r.dest?.address ?? null,
      destTel: r.dest?.tel ?? null,
    }));
}

/** 센터가 아직 업체를 안 부른 수거의 수 — 메뉴와 폰 홈의 숫자 */
export async function countPickupsToBook(): Promise<number> {
  const supabase = await createClient();

  /*
    ★ 목록(listPickupBoard)과 **같은 것을 셉니다** (2026-12-09). 전에는 수거대기를 통째로 세서,
      지운 주문에 딸린 수거가 있으면 숫자는 1 인데 들어가 보면 빈 화면이었습니다.
      숫자가 메뉴에 붙으면서 이 어긋남이 눈에 띄게 됩니다.
  */
  const { data } = await supabase
    .from('pickup_requests')
    .select('id, order_id, order:orders(deleted_at)')
    .eq('status', 'open')
    .limit(200);

  type Raw = { order_id: string | null; order: { deleted_at: string | null } | null };

  return ((data ?? []) as unknown as Raw[]).filter(
    (r) => r.order_id === null || (r.order !== null && !r.order.deleted_at),
  ).length;
}

/** 이 치과가 주문 없이 낸 수거 가운데 아직 안 끝난 것 — 같은 요청을 두 번 내지 않게 */
export async function listMyOpenPickupRequests(
  clinicOrgId: string,
): Promise<{ id: string; status: string; memo: string | null; createdAt: string }[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('pickup_requests')
    .select('id, status, memo, created_at')
    .eq('clinic_org_id', clinicOrgId)
    .is('order_id', null)
    .in('status', ['open', 'assigned'])
    .order('created_at', { ascending: false });

  return ((data ?? []) as { id: string; status: string; memo: string | null; created_at: string }[]).map((r) => ({
    id: r.id,
    status: r.status,
    memo: r.memo,
    createdAt: r.created_at,
  }));
}

