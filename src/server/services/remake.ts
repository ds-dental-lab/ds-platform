// =========================================================
// 놓을 위치: src/server/services/remake.ts
//
// 리메이크 신청. (설계서 §2.1 C-3, §4.5.2, Q-12, Q-15)
//
// 규칙 요약
//   신청 가능 상태 — shipping · completed 만 (리페어와 같은 시점)
//   신청 주체     — 치과
//   초기 상태     — received (디자인부터 다시 합니다)
//   배정          — 없음. 디자인센터가 다시 정합니다
//   태그          — is_remake, is_billable=false, parent_order_id
//   스캔 파일     — 원주문 재사용 + 신규 업로드 병행, 둘 다 비면 차단 (Q-12)
//
// ★ 리페어와 갈리는 지점은 '어디서부터 다시 하는가' 입니다.
//   리페어는 만든 물건을 손보는 것이라 기공소로 바로 갑니다(production_wait).
//   리메이크는 처음부터 다시 만드는 것이라 디자인부터 갑니다(received).
//   그래서 기공소도 승계하지 않습니다 — 다른 곳에 맡길 수 있어야 합니다.
//
// ★ 원주문은 숫자 두 개만 건드립니다.
//   remake_count 를 올리고 이슈를 하나 답니다. 항목·금액은 그대로 둡니다 —
//   다시 만든 이력이 원주문 금액에 섞이면 정산 근거가 흔들립니다 (§4.5.2).
//
// ★ 계보는 사슬을 타지 않고 root_order_id 로 한 번에 찾습니다.
//   3차 리메이크에서 첫 주문을 찾겠다고 parent 를 세 번 거슬러 오르면
//   조회가 늘어납니다. 뿌리를 그대로 물려줍니다.
// =========================================================

import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getSession } from '@/server/policies/session';
import { canRequestRemake, type OrderStatus , type Sector } from '@/server/domain/order-status';
import { todayInKst } from '@/server/domain/week';
import { defaultDueDate, checkDueDate } from '@/server/domain/due-date';
import { isValidCombination } from '@/server/domain/prosthesis';
import { getProsthesisCatalog } from '@/server/repositories/prosthesis';
import { getHolidayMap } from '@/server/repositories/holiday';
import { isValidShade } from '@/server/domain/shade';
import { publishOrderCreated } from '@/server/events';
import { carryBridges } from '@/server/domain/bridge';
import { loadOrderOptions, OPTIONS_UNREAD } from '@/server/services/order';
import { dropOrderShell } from '@/server/services/order-shell';
import { lacksImplantInfo } from '@/server/domain/implant';

const BUCKET = 'order-files';

/**
 * 치아 하나에 대한 변경. 안 바꾸면 필드를 비워 둡니다.
 *
 * ★ 바꾼 것만 담습니다. '그대로' 를 값으로 채워 보내면
 *   원주문이 나중에 고쳐졌을 때 옛 값이 박혀 버립니다.
 */
export interface RemakeChange {
  itemId: string;
  /** 보철 종류·재료를 바꿀 때만 */
  typeCode?: string;
  materialCode?: string;
  /** 쉐이드를 바꿀 때만 */
  shadeSystem?: string;
  shadeCervical?: string | null;
  shadeIncisal?: string | null;
}

export interface RemakeInput {
  orderId: string;
  /** 다시 만들 보철물. 원주문 order_items 의 id 들입니다 (부분 리메이크) */
  itemIds: string[];
  /** 치아별 사양 변경. 안 바꾼 치아는 여기 없습니다 */
  changes?: RemakeChange[];
  /** 요청시한. 리메이크도 그날 기준으로 다시 잡습니다 */
  dueDate?: string;
  /** 왜 다시 만드는지. 디자인센터가 그대로 봅니다 */
  notes: string;
  /** 그대로 쓸 원주문 스캔 파일. order_files 의 id 들입니다 */
  reuseFileIds: string[];
  /** 새로 올릴 파일이 있는가. 실제 업로드는 주문이 생긴 뒤 화면에서 합니다 */
  willUploadNew: boolean;
}

export type RemakeResult =
  | { ok: true; orderId: string; orderNo: string }
  | { ok: false; error: string };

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
  has_gingival: boolean;
}

export async function requestRemake(input: RemakeInput): Promise<RemakeResult> {
  const session = await getSession();
  if (!session?.orgId || (session.orgType !== 'clinic' && session.orgType !== 'design_center')) {
    return { ok: false, error: '치과 또는 디자인센터만 리메이크를 신청할 수 있습니다' };
  }

  if (input.itemIds.length === 0) {
    return { ok: false, error: '다시 만들 보철물을 하나 이상 골라 주세요' };
  }

  if (!input.notes.trim()) {
    return { ok: false, error: '왜 다시 만드는지 적어 주세요' };
  }

  // ★ Q-12 — 재사용도 신규도 없으면 디자인센터가 볼 것이 없습니다
  if (input.reuseFileIds.length === 0 && !input.willUploadNew) {
    return {
      ok: false,
      error: '스캔 파일이 있어야 합니다. 원주문 파일을 고르거나 새로 올려 주세요',
    };
  }

  const supabase = await createClient();

  const { data: parentRow } = await supabase
    .from('orders')
    .select(
      'id, status, clinic_org_id, design_org_id, order_type, ' +
        'patient_id, patient_label, patient_label_masked, ' +
        'root_order_id, remake_seq, remake_count',
    )
    .eq('id', input.orderId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!parentRow) return { ok: false, error: '주문을 찾을 수 없습니다' };
  // ★ 임시치아만 주문은 리메이크 대상이 아닙니다 — 다시 뽑기는 치과 책갈피의 「↻ 다시 뽑기」 (2026-10-22)
  if ((parentRow as { order_type?: string }).order_type === 'temp') {
    return { ok: false, error: '임시치아만 있는 주문에는 리메이크를 넣을 수 없습니다 — 다시 뽑기를 써 주세요' };
  }

  const parent = parentRow as unknown as {
    id: string;
    status: OrderStatus;
    clinic_org_id: string;
    design_org_id: string | null;
    order_type: string;
    patient_id: string | null;
    patient_label: string;
    patient_label_masked: string;
    root_order_id: string | null;
    remake_seq: number;
    remake_count: number;
  };

  /*
    ★ 화면에서 버튼을 숨기는 것은 UX 일 뿐입니다. 여기서 다시 봅니다.

    ★ 넣는 사람이 그 주문의 치과이거나 디자인센터여야 합니다.
      기공소는 배정받은 주문을 볼 수 있으므로 RLS 만으로는 부족합니다.
  */
  const sector: Sector =
    parent.clinic_org_id === session.orgId
      ? 'clinic'
      : parent.design_org_id === session.orgId
        ? 'design_center'
        : 'lab';

  if (!canRequestRemake(parent.status, sector)) {
    return { ok: false, error: '리메이크는 배송·완료 상태에서만 신청할 수 있습니다' };
  }

  // 남의 주문 항목 id 를 섞어 보내도 통과하면 안 됩니다
  const { data: itemRows } = await supabase
    .from('order_items')
    .select(
      'id, tooth_number, slot, type_code, material_code, is_pontic, ' +
        'shade_system, shade_cervical, shade_incisal, ' +
        'implant_manufacturer, implant_type, implant_size, implant_screw, implant_option, has_gingival',
    )
    .eq('order_id', parent.id)
    .in('id', input.itemIds);

  if (!itemRows || itemRows.length !== input.itemIds.length) {
    return { ok: false, error: '고른 보철물이 이 주문의 것이 아닙니다' };
  }

  const items = itemRows as unknown as CopyableItem[];

  // ---------- 바꾼 사양이 실제로 있는 조합인지 ----------
  //
  // ★ 화면의 셀렉트가 목록을 좁혀 주지만 그것만 믿지 않습니다.
  //   여기서 걸러야 없는 재료·없는 색조가 주문서에 박히지 않습니다.
  const changes = (input.changes ?? []).filter((c) => input.itemIds.includes(c.itemId));
  const catalog = await getProsthesisCatalog();

  for (const change of changes) {
    const base = items.find((i) => i.id === change.itemId);
    if (!base) return { ok: false, error: '바꾸려는 보철물이 이 주문의 것이 아닙니다' };

    const typeCode = change.typeCode ?? base.type_code;
    const materialCode = change.materialCode ?? base.material_code;

    if (!isValidCombination(catalog, typeCode, materialCode)) {
      return {
        ok: false,
        error: `${base.tooth_number}번 — 바꾼 종류와 재료가 맞지 않습니다`,
      };
    }

    // ★ 임플란트로 바꾸는데 임플란트 정보가 없으면 **만들기 전에** 막습니다 (2026-11-30).
    //   리메이크 화면에는 제조사·종류를 넣는 칸이 없습니다 — DB 가 뒤에서 막으면 껍데기가 남습니다.
    if (lacksImplantInfo({
      typeCode,
      isPontic: base.is_pontic,
      manufacturer: base.implant_manufacturer,
      type: base.implant_type,
    })) {
      return {
        ok: false,
        error: `${base.tooth_number}번 — 임플란트로 바꾸려면 임플란트 정보가 필요합니다. 리메이크 말고 새 주문으로 넣어 주세요`,
      };
    }

    const system = change.shadeSystem ?? base.shade_system;
    if (system) {
      for (const shade of [change.shadeCervical, change.shadeIncisal]) {
        if (shade && !isValidShade(system, shade)) {
          return {
            ok: false,
            error: `${base.tooth_number}번 — ${shade} 는 선택한 쉐이드 체계에 없습니다`,
          };
        }
      }
    }
  }

  // 재사용할 파일도 같은 방식으로 확인합니다
  const reuse: { id: string; storage_path: string; file_name: string; file_size: number | null; mime_type: string | null }[] = [];

  if (input.reuseFileIds.length > 0) {
    const { data: fileRows } = await supabase
      .from('order_files')
      .select('id, storage_path, file_name, file_size, mime_type')
      .eq('order_id', parent.id)
      .is('deleted_at', null)
      .in('id', input.reuseFileIds);

    if (!fileRows || fileRows.length !== input.reuseFileIds.length) {
      return { ok: false, error: '고른 파일이 이 주문의 것이 아닙니다' };
    }
    reuse.push(...fileRows);
  }

  /*
    ★★ 제작옵션과 브릿지 묶음도 원주문에서 옮깁니다 (2026-11-24).

      전에는 보철물 줄만 옮겼습니다. 그래서 리메이크는 **제작옵션이 비고**
      (옵션 없는 주문 9건이 전부 리메이크였습니다 — 일반 주문 312건은 전부 있음),
      **브릿지가 낱개 크라운으로** 들어갔습니다. 나중에 주문을 한 번 고쳐 저장한
      리메이크만 채워져 있었습니다.

    ★ **주문을 만들기 전에** 읽습니다. 못 읽었으면 아무것도 안 만들고 돌려보냅니다.
    ★ 옵션은 원주문의 값을 그대로, 원주문에 없는 그룹은 기본값으로 채웁니다.
  */
  const { data: parentOptionRows, error: parentOptionError } = await supabase
    .from('order_options')
    .select('option_group_id, option_value_id')
    .eq('order_id', parent.id);
  if (parentOptionError || !parentOptionRows) return { ok: false, error: OPTIONS_UNREAD };

  const remakeOptions = await loadOrderOptions(
    supabase,
    Object.fromEntries(
      (parentOptionRows as { option_group_id: string; option_value_id: string }[]).map((r) => [
        r.option_group_id,
        r.option_value_id,
      ]),
    ),
  );
  if (!remakeOptions) return { ok: false, error: OPTIONS_UNREAD };

  const { data: parentBridgeRows, error: parentBridgeError } = await supabase
    .from('order_bridges')
    .select('id, order_bridge_members(order_item_id)')
    .eq('order_id', parent.id);
  if (parentBridgeError || !parentBridgeRows) {
    return { ok: false, error: '원주문의 브릿지 연결을 읽지 못해 만들지 않았습니다. 잠시 뒤 다시 해 주세요' };
  }

  const parentBridges = (
    parentBridgeRows as unknown as { order_bridge_members: { order_item_id: string }[] | null }[]
  ).map((b) => (b.order_bridge_members ?? []).map((m) => m.order_item_id));

  const { data: orderNo, error: noError } = await supabase.rpc('next_order_no');
  if (noError || !orderNo) {
    return { ok: false, error: '주문번호를 만들지 못했습니다' };
  }

  const today = todayInKst();

  // ★ 요청시한은 리메이크 신청일 기준으로 다시 잡습니다.
  //   원주문 시한은 이미 지났습니다. 일반 주문과 같은 규칙을 씁니다.
  const holidays = await getHolidayMap();
  const dueDate = input.dueDate ?? defaultDueDate(today, holidays);
  const verdict = checkDueDate(dueDate, today, 'standard', holidays);
  if (!verdict.selectable) {
    return { ok: false, error: verdict.reason ?? '고를 수 없는 요청시한입니다' };
  }

  const { data: remake, error: remakeError } = await supabase
    .from('orders')
    .insert({
      order_no: orderNo,
      clinic_org_id: parent.clinic_org_id,
      design_org_id: parent.design_org_id,
      // ★ 기공소는 비워 둡니다. 디자인센터가 다시 정합니다
      lab_org_id: null,
      patient_id: parent.patient_id,
      patient_label: parent.patient_label,
      patient_label_masked: parent.patient_label_masked,
      order_type: parent.order_type,
      status: 'received',
      due_date: dueDate,
      notes: input.notes.trim(),
      is_remake: true,
      is_billable: false,                              // 청구 제외 (§2.1 C-3)
      parent_order_id: parent.id,
      root_order_id: parent.root_order_id ?? parent.id,
      remake_seq: parent.remake_seq + 1,
      created_by: session.user.id,
      received_at: new Date().toISOString(),
    })
    .select('id, order_no')
    .single();

  if (remakeError || !remake) {
    return { ok: false, error: `리메이크를 만들지 못했습니다: ${remakeError?.message}` };
  }

  // 고른 보철물만 옮깁니다 — 부분 리메이크가 됩니다 (§3.2)
  //
  // ★ 바꾼 치아는 새 값으로 갈아 넣습니다.
  //   원주문 항목은 그대로 두므로, 나중에 정산이 부모와 견주어
  //   차액을 뽑을 수 있습니다 (parent_order_id + tooth_number).
  const changeOf = new Map(changes.map((c) => [c.itemId, c]));
  const newIdOf = new Map(items.map((item) => [item.id, crypto.randomUUID()]));

  const rows = items.map((item) => {
    const c = changeOf.get(item.id);

    return {
    // ★ id 를 여기서 정합니다 — 원주문의 어느 줄에서 왔는지 알아야 묶음을 옮깁니다
    id: newIdOf.get(item.id),
    order_id: remake.id,
    tooth_number: item.tooth_number,
    slot: item.slot,
    type_code: c?.typeCode ?? item.type_code,
    material_code: c?.materialCode ?? item.material_code,
    is_pontic: item.is_pontic,
    shade_system: c?.shadeSystem ?? item.shade_system,
    shade_cervical: c && 'shadeCervical' in c ? c.shadeCervical ?? null : item.shade_cervical,
    shade_incisal: c && 'shadeIncisal' in c ? c.shadeIncisal ?? null : item.shade_incisal,
    implant_manufacturer: item.implant_manufacturer,
    implant_type: item.implant_type,
    implant_size: item.implant_size,
    implant_screw: item.implant_screw,
    implant_option: item.implant_option,
    has_gingival: item.has_gingival,
    };
  });

  const { error: itemError } = await supabase.from('order_items').insert(rows);

  if (itemError) {
    // ★ 사용자 열쇠의 delete 는 0줄을 지우고 조용했습니다 — 실제로 치우고, 못 치우면 알립니다 (2026-11-30)
    const left = await dropOrderShell(remake.id);
    return { ok: false, error: `보철물을 옮기지 못했습니다: ${itemError.message}${left}` };
  }

  // ---------- 브릿지 묶음 · 제작옵션 ----------
  //
  // ★ 못 넣으면 리메이크를 무르고 알립니다 — 묶음이나 옵션이 빠진 채 접수되면
  //   디자인이 낱개로 나갑니다.
  const undo = async (what: string, why: string): Promise<RemakeResult> => {
    const left = await dropOrderShell(remake.id);
    return { ok: false, error: `${what} 옮기지 못해 리메이크를 만들지 않았습니다. 다시 해 주세요: ${why}${left}` };
  };

  const carried = carryBridges(
    parentBridges,
    rows.map((row, i) => ({
      parentItemId: items[i].id,
      newItemId: row.id as string,
      typeCode: row.type_code,
      materialCode: row.material_code,
    })),
  );

  for (const members of carried) {
    const { data: bridge, error: bridgeError } = await supabase
      .from('order_bridges')
      .insert({ order_id: remake.id, created_by_rule: true })
      .select('id')
      .single();
    if (bridgeError || !bridge) return undo('브릿지 연결을', bridgeError?.message ?? '묶음 줄이 들어가지 않았습니다');

    const { error: memberError } = await supabase
      .from('order_bridge_members')
      .insert(members.map((id) => ({ bridge_id: bridge.id, order_item_id: id })));
    if (memberError) return undo('브릿지 연결을', memberError.message);
  }

  const remakeOptionRows = Object.entries(remakeOptions).map(([groupId, valueId]) => ({
    order_id: remake.id,
    option_group_id: groupId,
    option_value_id: valueId,
  }));

  if (remakeOptionRows.length > 0) {
    const { error: optionError } = await supabase.from('order_options').insert(remakeOptionRows);
    if (optionError) return undo('제작옵션을', optionError.message);
  }

  // ---------- 스캔 파일 재사용 (Q-12) ----------
  //
  // ★ order_files.storage_path 에 unique 가 걸려 있어 같은 경로를 두 번
  //   넣을 수 없습니다. 저장소에서 객체를 복사해 새 경로를 만듭니다.
  //   내려받았다 다시 올리지 않고 서버끼리 복사하므로 STL 이 커도 쌉니다.
  //
  // ★★ 하나라도 못 옮기면 **리메이크를 무르고 알립니다** (2026-11-24).
  //   전에는 실패한 파일을 건너뛰고 "화면에서 보이니 다시 올리면 된다" 고 적어
  //   뒀지만, 실제로는 **아무 데도 안 보였습니다.** 스캔이 빠진 리메이크가
  //   접수되면 센터는 볼 것이 없고, 치과는 다 넘어간 줄 압니다.
  // ★ 무를 때는 이미 복사한 덩어리도 치웁니다 — 안 치우면 주인 없는 파일이 남습니다.
  const copied: string[] = [];
  const undoScans = async (name: string, why: string): Promise<RemakeResult> => {
    if (copied.length > 0) await supabase.storage.from(BUCKET).remove(copied);
    return undo(`스캔 파일(${name})을`, why);
  };

  for (const file of reuse) {
    const ext = file.storage_path.includes('.') ? file.storage_path.split('.').pop() : '';
    const target = `orders/${remake.id}/${crypto.randomUUID()}_file${ext ? '.' + ext : ''}`;

    const { error: copyError } = await supabase.storage
      .from(BUCKET)
      .copy(file.storage_path, target);

    if (copyError) return undoScans(file.file_name, copyError.message);
    copied.push(target);

    const { error: fileError } = await supabase.from('order_files').insert({
      order_id: remake.id,
      kind: 'scan',
      storage_path: target,
      file_name: file.file_name,
      file_size: file.file_size,
      mime_type: file.mime_type,
      uploaded_by: session.user.id,
    });

    if (fileError) return undoScans(file.file_name, fileError.message);
  }

  // ---------- 원주문에 흔적 남기기 ----------
  await supabase
    .from('orders')
    .update({ remake_count: parent.remake_count + 1 })
    .eq('id', parent.id);

  await supabase.from('order_issues').insert({
    order_id: parent.id,
    issue_type: 'remake',
    opened_by_org_id: session.orgId,
    reason: input.notes.trim(),
  });
  /*
    ★★ **리메이크 주문 자신에게도 딱지를 붙입니다** (점검 2026-10-21).

      딱지가 원주문(완료)에만 있었습니다. 그런데 센터의 리메이크 필터와
      HOME 은 2026-10-20 부터 '접수 상태인 것만' 세기로 했습니다 — 완료된
      원주문은 안 세고, 새로 생긴 리메이크 주문은 딱지가 없어 안 셉니다.
      **둘 다 안 세니 센터 필터의 리메이크는 영영 0** 이었습니다 (실제 DB 에서
      확인 — 리메이크 ORD-261015-010 의 이슈 줄 없음).

      리페어는 처음부터 자기 주문에 붙였습니다 (지금 손이 가야 하는 건이
      그것이라서). 리메이크도 같습니다 — 접수된 리메이크가 센터 필터에
      잡히고, 디자인에 들어가면 접수 규칙에 따라 필터에서 빠집니다.
      원주문의 딱지는 그대로 둡니다 — "이 건이 다시 만들어졌다" 는 이력입니다.
  */
  await supabase.from('order_issues').insert({
    order_id: remake.id,
    issue_type: 'remake',
    opened_by_org_id: session.orgId,
    reason: input.notes.trim(),
  });

  // 새 주문의 시작점 (from 은 비어 있습니다 — 생성이니까)
  await supabase.from('order_status_history').insert({
    order_id: remake.id,
    from_status: null,
    to_status: 'received',
    actor_org_id: session.orgId,
    actor_user_id: session.user.id,
    reason: input.notes.trim(),
  });

  /*
    ★ 리메이크만 알림이 없었습니다 (2026-08-13 점검에서 발견).

      새 주문은 publishOrderCreated, 리페어는 publishRepairRequested 로
      알림이 갔는데 **리메이크만 아무 데도 안 알렸습니다.** 접수 칸의
      숫자만 조용히 하나 늘었습니다.

      리메이크는 새 주문보다 급합니다 — 이미 한 번 만들어 보낸 것이
      잘못됐다는 뜻이고, 환자는 이미 헛걸음을 했습니다. 그런데 정작
      그것만 종이 안 울리고 있었습니다.
  */
  await publishOrderCreated({
    orderId: remake.id,
    actorOrgId: session.orgId,
    actorUserId: session.user.id,
    kind: 'remake',
  });

  return { ok: true, orderId: remake.id, orderNo: remake.order_no };
}
