// =========================================================
// 놓을 위치: src/server/services/repair.ts
//
// 리페어 신청. (설계서 §4.5 리페어 생성 규칙 v0.4, Q-13, Q-15)
//
// 규칙 요약
//   신청 가능 상태 — shipping · completed 만 (리메이크와 같은 시점)
//   신청 주체     — 치과
//   초기 상태     — production_wait (디자인센터를 거치지 않습니다)
//   배정          — 원주문의 기공소를 그대로 승계
//   태그          — is_repair, is_billable=false, parent_order_id
//   알림          — 배정된 기공소에게
//
// ★ 원주문은 건드리지 않습니다.
//   고친 이력이 원주문 금액에 섞이면 정산 근거가 흔들립니다 (§4.5.2).
//
// ★ 리페어에는 수거가 따라옵니다.
//   고칠 보철물을 기공소가 가져가야 합니다. 그래서 같은 트랜잭션에서
//   pickup_requests 를 함께 만듭니다.
// =========================================================

import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getSession } from '@/server/policies/session';
import { canRequestRepair, type OrderStatus, type Sector } from '@/server/domain/order-status';
import { publishRepairRequested } from '@/server/events';
import { todayInKst } from '@/server/domain/week';
import { defaultDueDate, checkDueDate } from '@/server/domain/due-date';
import { getHolidayMap } from '@/server/repositories/holiday';
import { dropOrderShell } from '@/server/services/order-shell';
import { repairAlreadyRunning } from '@/server/domain/pickup';

export interface RepairInput {
  orderId: string;
  /** 고칠 보철물. 원주문 order_items 의 id 들입니다 */
  itemIds: string[];
  /** 무엇이 문제인지. 기공소가 그대로 봅니다 */
  notes: string;
  /**
   * 언제까지 고쳐 달라는가. (사용자 요청 2026-08-12)
   *
   * ★ 리페어에도 시한이 필요합니다.
   *   전에는 기본값(5영업일)을 조용히 박았습니다. 그런데 리페어는
   *   대개 급합니다 — 환자가 다시 오는 날이 정해져 있습니다.
   *   그 날짜를 못 적으면 기공소가 우선순위를 알 수 없습니다.
   */
  dueDate?: string;
}

export type RepairResult =
  | { ok: true; orderId: string; orderNo: string }
  | { ok: false; error: string };

/** 리페어 주문으로 옮겨 담을 보철물의 모양 */
interface CopyableItem {
  id: string;
  tooth_number: number;
  slot: number;
  type_code: string;
  material_code: string;
  is_pontic: boolean;
  shade_system: string | null;
  shade_cervical: string | null;
  shade_incisal: string | null;
  implant_manufacturer: string | null;
  implant_type: string | null;
  implant_size: string | null;
  implant_screw: string | null;
  implant_option: string | null;
}

export async function requestRepair(input: RepairInput): Promise<RepairResult> {
  const session = await getSession();
  if (!session?.orgId || (session.orgType !== 'clinic' && session.orgType !== 'design_center')) {
    return { ok: false, error: '치과 또는 디자인센터만 리페어를 신청할 수 있습니다' };
  }

  if (input.itemIds.length === 0) {
    return { ok: false, error: '고칠 보철물을 하나 이상 골라 주세요' };
  }

  if (!input.notes.trim()) {
    return { ok: false, error: '어디가 어떻게 문제인지 적어 주세요' };
  }

  const supabase = await createClient();

  // 원주문 — RLS 가 남의 주문을 걸러 줍니다
  const { data: parentRow } = await supabase
    .from('orders')
    .select(
      'id, status, clinic_org_id, design_org_id, lab_org_id, ' +
        'patient_id, patient_label, patient_label_masked, order_type',
    )
    .eq('id', input.orderId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!parentRow) return { ok: false, error: '주문을 찾을 수 없습니다' };
  // ★ 임시치아만 주문은 리페어 대상이 아닙니다 — 다시 뽑기는 치과 책갈피의 「↻ 다시 뽑기」 (2026-10-22)
  if ((parentRow as { order_type?: string }).order_type === 'temp') {
    return { ok: false, error: '임시치아만 있는 주문에는 리페어를 넣을 수 없습니다 — 다시 뽑기를 써 주세요' };
  }

  const parent = parentRow as unknown as {
    id: string;
    status: OrderStatus;
    clinic_org_id: string;
    design_org_id: string | null;
    lab_org_id: string | null;
    patient_id: string | null;
    patient_label: string;
    patient_label_masked: string;
    order_type: string;
  };

  /*
    ★ 화면에서 버튼을 숨기는 것은 UX 일 뿐입니다. 여기서 다시 봅니다.

    ★ 넣는 사람이 그 주문의 치과이거나 디자인센터여야 합니다.
      RLS 가 남의 주문을 이미 걸렀지만, 기공소는 배정받은 주문을
      볼 수 있으므로 여기서 한 번 더 가릅니다.
  */
  const sector: Sector =
    parent.clinic_org_id === session.orgId
      ? 'clinic'
      : parent.design_org_id === session.orgId
        ? 'design_center'
        : 'lab';

  if (!canRequestRepair(parent.status, sector)) {
    return {
      ok: false,
      error: '리페어는 배송·완료 상태에서만 신청할 수 있습니다',
    };
  }

  if (!parent.lab_org_id) {
    return {
      ok: false,
      // ★ 치과가 읽는 글입니다 — 기공소를 말하지 않습니다 (2026-09-11 규칙)
      error: '이 주문은 아직 제작처가 정해지지 않아 리페어를 접수할 수 없습니다. 덴플로우에 문의해 주세요',
    };
  }

  // 고를 수 있는 보철물이 맞는지 확인합니다.
  // 남의 주문 항목 id 를 섞어 보내도 통과하면 안 됩니다.
  const { data: itemRows } = await supabase
    .from('order_items')
    .select('id, tooth_number, slot, type_code, material_code, is_pontic, ' +
      'shade_system, shade_cervical, shade_incisal, ' +
      'implant_manufacturer, implant_type, implant_size, implant_screw, implant_option')
    .eq('order_id', parent.id)
    .in('id', input.itemIds);

  if (!itemRows || itemRows.length !== input.itemIds.length) {
    return { ok: false, error: '고른 보철물이 이 주문의 것이 아닙니다' };
  }

  const items = itemRows as unknown as CopyableItem[];

  /*
    ★★ **같은 보철의 리페어가 이미 진행 중이면 막습니다** (사용자 결정 2026-12-09 —
      "실수로 두 번 누르는 게 된다면 막는 게 좋을 것 같은데").
      넣을 때마다 주문과 수거요청이 하나씩 생기므로, 두 번 누르면 기사를 두 번 부르고
      받는 쪽은 같은 보철을 두 건으로 봅니다.
    ★ 규칙은 domain/pickup 의 repairAlreadyRunning — 같은 치아가 겹치고, 그 리페어가
      아직 돌려보내기 전(제작대기·제작)일 때만. 다른 치아는 따로 넣을 수 있습니다.
    ★ 읽다가 틀어지면 막지 않습니다 — 이 검사가 고장 났다고 리페어를 못 넣으면 안 됩니다.
  */
  const { data: running, error: runningError } = await supabase
    .from('orders')
    .select('order_no, status, order_items(tooth_number)')
    .eq('parent_order_id', parent.id)
    .eq('is_repair', true)
    .is('deleted_at', null);

  if (runningError) {
    console.error('[repair] 진행 중인 리페어를 못 읽었습니다', runningError);
  } else {
    const clash = repairAlreadyRunning(
      items.map((i) => i.tooth_number),
      ((running ?? []) as unknown as {
        order_no: string;
        status: string;
        order_items: { tooth_number: number }[] | null;
      }[]).map((r) => ({
        orderNo: r.order_no,
        status: r.status,
        teeth: (r.order_items ?? []).map((i) => i.tooth_number),
      })),
    );

    if (clash) {
      return {
        ok: false,
        error:
          `${clash.teeth.join(', ')}번은 이미 리페어가 접수되어 진행 중입니다 (${clash.orderNo}). ` +
          '추가로 전할 말은 그 주문의 대화에 남겨 주세요',
      };
    }
  }

  /*
    ★ 요청시한을 여기서도 검사합니다 (사용자 신고 2026-08-13 —
      "요칭일자가 당일로 온 경우").

      주문등록과 리메이크는 checkDueDate 를 지나는데 **리페어만
      안 지났습니다.** 화면이 보낸 날짜를 그대로 저장했습니다 —
      당일이든 지난 날이든 들어왔습니다.

    ★ 기본값도 도메인 것을 씁니다.
      전에는 이 파일 안에서 `+7일` 을 세었습니다. 달력으로 세니
      일요일·공휴일에 걸릴 수 있었습니다. 다른 화면과 같은 규칙이어야
      "왜 여기만 다르냐" 가 안 생깁니다.
  */
  const today = todayInKst();
  const holidays = await getHolidayMap();
  const dueDate = input.dueDate || defaultDueDate(today, holidays);

  // ★ 리페어는 일반 주문보다 하루 빠른 날부터 받습니다 (사용자 2026-12-09) — 화면도 같은 'repair' 로 칸을 만듭니다
  const verdict = checkDueDate(dueDate, today, 'repair', holidays);
  if (!verdict.selectable) {
    return { ok: false, error: verdict.reason ?? '고를 수 없는 요청시한입니다' };
  }

  const { data: orderNo, error: noError } = await supabase.rpc('next_order_no');
  if (noError || !orderNo) {
    return { ok: false, error: '주문번호를 만들지 못했습니다' };
  }

  // 리페어 주문 — 디자인 단계를 건너뛰고 바로 제작대기로 들어갑니다
  const { data: repair, error: repairError } = await supabase
    .from('orders')
    .insert({
      order_no: orderNo,
      clinic_org_id: parent.clinic_org_id,
      design_org_id: parent.design_org_id,
      lab_org_id: parent.lab_org_id,      // 원주문 기공소 승계
      patient_id: parent.patient_id,
      patient_label: parent.patient_label,
      patient_label_masked: parent.patient_label_masked,
      order_type: 'repair',
      status: 'production_wait',
      // 안 주면 기본값으로 버팁니다 — 시한 없는 주문은 만들지 않습니다
      due_date: dueDate,
      notes: input.notes.trim(),
      is_repair: true,
      is_billable: false,                 // 청구 제외 (§4.5)
      parent_order_id: parent.id,
      created_by: session.user.id,
      received_at: new Date().toISOString(),
    })
    .select('id, order_no')
    .single();

  if (repairError || !repair) {
    return { ok: false, error: `리페어를 만들지 못했습니다: ${repairError?.message}` };
  }

  // 고칠 보철물만 복사합니다. 전체가 아니라 고른 것만입니다.
  const rows = items.map((item) => ({
    order_id: repair.id,
    tooth_number: item.tooth_number,
    slot: item.slot,
    type_code: item.type_code,
    material_code: item.material_code,
    is_pontic: item.is_pontic,
    shade_system: item.shade_system,
    shade_cervical: item.shade_cervical,
    shade_incisal: item.shade_incisal,
    implant_manufacturer: item.implant_manufacturer,
    implant_type: item.implant_type,
    implant_size: item.implant_size,
    implant_screw: item.implant_screw,
    implant_option: item.implant_option,
  }));

  const { error: itemError } = await supabase.from('order_items').insert(rows);

  if (itemError) {
    // 항목 없는 리페어 주문이 남으면 안 됩니다
    const left = await dropOrderShell(repair.id);
    return { ok: false, error: `보철물을 옮기지 못했습니다: ${itemError.message}${left}` };
  }

  // 수거요청 — 고칠 보철물을 기공소가 가져가야 합니다
  /*
    ★★ **실패를 삼키지 않습니다** (2026-12-09).
      전에는 결과를 안 봤습니다. 수거요청 없이 리페어만 서면 —
        · "물건을 받기 전에는 제작 시작 못 함" 잠금이 풀린 채가 되고
        · 센터 수거 화면에도 안 떠서 아무도 기사를 안 부릅니다.
      조용히 반쯤 된 것보다, 안 됐다고 말하고 다시 넣게 하는 편이 낫습니다.
  */
  const { error: pickupError } = await supabase.from('pickup_requests').insert({
    clinic_org_id: parent.clinic_org_id,
    lab_org_id: parent.lab_org_id,
    order_id: repair.id,
    kind: 'prosthesis',
    status: 'open',
    memo: input.notes.trim(),
    requested_by_user_id: session.user.id,
  });

  if (pickupError) {
    const left = await dropOrderShell(repair.id);
    return {
      ok: false,
      error: `수거요청을 만들지 못해 리페어를 접수하지 못했습니다: ${pickupError.message}${left}`,
    };
  }

  /*
    ★ 리페어 딱지 (사용자 요청 2026-08-13).
      "리페어 요청 건에 대한 주문에 관해서는 리페어 이슈 딱지가
       표현되었으면 해. 또한 Home 진행중 이슈에 카운트 됬으면 해"

    ★ 딱지는 **리페어 주문 자신**에게 붙입니다. 원주문이 아닙니다.
      리메이크는 원주문에 붙였는데, 그쪽은 "이 건이 다시 만들어졌다" 는
      원주문의 흠이라 그게 맞습니다. 리페어는 다릅니다 —
      지금 손이 가야 하는 것은 새로 만들어진 그 리페어 건입니다.
      원주문은 대개 이미 완료라, 거기 붙이면 '진행중 이슈' 에서
      조용히 빠집니다 (HOME 은 끝난 주문을 세지 않습니다).

    ★ 닫지 않습니다. 리페어 주문이 완료되면 HOME 카운트에서 저절로
      빠지고, 목록의 딱지는 그대로 남습니다 — 그 주문은 끝난 뒤에도
      리페어 건이 맞습니다.
  */
  await supabase.from('order_issues').insert({
    order_id: repair.id,
    issue_type: 'repair',
    opened_by_org_id: session.orgId,
    reason: input.notes.trim(),
  });

  // 상태 이력에 시작점을 남깁니다 (from 은 비어 있습니다 — 생성이니까)
  await supabase.from('order_status_history').insert({
    order_id: repair.id,
    from_status: null,
    to_status: 'production_wait',
    actor_org_id: session.orgId,
    actor_user_id: session.user.id,
    reason: input.notes.trim(),
  });

  await publishRepairRequested({
    repairOrderId: repair.id,
    parentOrderId: parent.id,
    labOrgId: parent.lab_org_id,
    actorOrgId: session.orgId,
    actorUserId: session.user.id,
    notes: input.notes.trim(),
  });

  return { ok: true, orderId: repair.id, orderNo: repair.order_no };
}

