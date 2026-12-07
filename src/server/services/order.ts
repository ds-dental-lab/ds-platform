// =========================================================
// 놓을 위치: src/server/services/order.ts
//
// 주문 저장. (설계서 §5.2 서비스 계층)
//
// ★ 화면에서 온 데이터를 그대로 믿지 않습니다.
//   브라우저는 조작할 수 있으므로 저장 직전에 도메인 규칙으로 다시 검사합니다.
//   (설계서 §5.3 결정 2 — 2중 검사)
// =========================================================

import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getSession } from '@/server/policies/session';
import { isValidTooth } from '@/server/domain/tooth';
import {
  isValidCombination,
  requiresImplantModel,
  requiresShade,
  allowsGingival,
  type ProsthesisCatalog,
} from '@/server/domain/prosthesis';
import { isAllowedPair, MAX_PER_TOOTH, unpairedAutoTooth, type Placement } from '@/server/domain/duplicate';
import {
  findSameScanOrder,
  sameScanMessage,
  sameTeeth,
  usableSizes,
  SAME_SCAN_DAYS,
  type ExistingScanOrder,
} from '@/server/domain/same-scan';
import { computeBridges, type ToothPlacement } from '@/server/domain/bridge';
import { isValidShade } from '@/server/domain/shade';
import { resolveOrderOptions } from '@/server/domain/production-option';
import { checkDueDate, sameDueDate, type DueDatePolicy } from '@/server/domain/due-date';
import type { HolidayMap } from '@/server/domain/holiday';
import { canEditSpec, type OrderStatus } from '@/server/domain/order-status';
import {
  effectiveOrderType,
  setupForOrderType,
  needsTeardown,
  lockedOrderType,
  isOrderable,
  type OrderType,
} from '@/server/domain/order-type';
import { todayInKst } from '@/server/domain/week';
import { publishOrderCreated } from '@/server/events';
import { getProsthesisCatalog } from '@/server/repositories/prosthesis';
import { getHolidayMap } from '@/server/repositories/holiday';
import { syncAutoJob } from '@/server/repositories/auto-print';
import { dropOrderShell } from '@/server/services/order-shell';

// ---------- 입력 모양 ----------

export interface OrderItemInput {
  tooth: number;
  typeCode: string;
  materialCode: string;
  isPontic?: boolean;
  shadeSystem?: string | null;
  shadeCervical?: string | null;
  shadeIncisal?: string | null;
  implantManufacturer?: string | null;
  implantType?: string | null;
  implantSize?: string | null;
  implantScrew?: string | null;
  implantOption?: string | null;
  /** 치은포셀린. 추가 과금 항목입니다 */
  hasGingival?: boolean;
}

export interface CreateOrderInput {
  /**
   * 어느 치과의 주문인가. 디자인센터 주문등록에서 고릅니다.
   *
   * ★ 치과 계정이 보낸 값은 **무시합니다**.
   *   치과가 이 칸에 남의 치과 id 를 넣어 주문을 떠넘기지 못하게,
   *   치과일 때는 언제나 자기 소속으로 덮어씁니다.
   */
  clinicOrgId?: string | null;
  patientId?: string | null;
  patientLabel: string;
  orderType?: 'modelless' | 'analog' | 'with_model' | 'model_only' | 'repair';
  dueDate: string;          // YYYY-MM-DD
  notes?: string;
  items: OrderItemInput[];
  severedKeys?: string[];   // 사용자가 끊어 둔 브릿지 연결
  /** 제작옵션 — { 그룹id: 값id } (명세서 §4.2.8) */
  options?: Record<string, string>;
  /**
   * 이 주문에 지금부터 올릴 스캔 파일이 몇 개인가. (작업지시서 §3-3)
   *
   * ★ 하나라도 있으면 주문은 **업로드중**으로 태어납니다.
   *   파일이 다 자리를 잡으면 DB 가 스스로 접수로 옮깁니다.
   *
   * ★ **수를 어디에 적어 두지는 않습니다.**
   *   전에 `orders.scan_file_expected` 칸이 있었는데 바로 다음
   *   마이그레이션이 걷어냈습니다 — 개수만으로는 '무엇이' 빠졌는지
   *   모르기 때문입니다. 지금 매니페스트는 **올리기 전에 만들어 두는
   *   order_files 줄**입니다. 이름과 크기가 거기 있습니다.
   *
   *   그래서 이 값은 '업로드중으로 시작할까' 를 정하는 데만 씁니다.
   */
  plannedFileCount?: number;
  /**
   * 같은 스캔으로 같은 것을 두 번 주문하지 못하게 견줄 재료 (2026-12-07).
   *
   *   incomingScanId   — 치과 PC 가 올려 둔 스캔으로 넣는 주문. 크기는 **서버가 표에서** 읽습니다
   *   plannedScanSizes — 화면에서 고른 파일들의 바이트 크기 (올리기 전)
   *
   * ★ 없으면 견주지 않습니다 (파일 없이 넣는 주문).
   */
  incomingScanId?: string | null;
  plannedScanSizes?: number[];
  /**
   * 같은 스캔인 줄 **알고도** 넣겠다 — 창에서 「그래도 하나 더 등록」 을 눌렀을 때만 true.
   * 넣을지는 치과가 정합니다 (사용자 결정 2026-12-07). 실수만 걸러 냅니다.
   */
  allowSameScan?: boolean;
}

export type CreateOrderResult =
  | { ok: true; orderId: string; orderNo: string }
  | {
      ok: false;
      error: string;
      /**
       * 같은 스캔으로 이미 넣은 주문 때문에 막혔을 때만 옵니다 (2026-12-07).
       * 화면은 이것이 있으면 빨간 띠 대신 **창**을 띄웁니다 — 띠는 안 읽혔습니다.
       */
      sameScan?: { orderId: string; orderNo: string; teeth: number[] };
    };

// ---------- 검증 ----------

/**
 * 저장해도 되는 주문인지 확인합니다.
 * 문제가 있으면 첫 번째 이유를 돌려줍니다.
 */
export function validateOrder(
  input: CreateOrderInput,
  /**
   * 제품 목록. 반드시 줍니다.
   *
   * ★ 없으면 건너뛰게 두지 않습니다.
   *   빠뜨렸을 때 조용히 통과하면, 없는 재료가 주문서에 박혀도
   *   아무도 모릅니다. 인자를 빼먹으면 타입이 먼저 막아야 합니다.
   */
  catalog: ProsthesisCatalog,
  today?: string,
  /**
   * 요청시한 규칙. 디자인센터는 오늘부터입니다.
   * ★ 화면이 보낸 값이 아니라 **누가 로그인했는지**로 정합니다 —
   *   치과가 'free' 를 보내 최소 납기를 건너뛸 수 없어야 합니다.
   */
  dueDatePolicy: DueDatePolicy = 'standard',
  holidays: HolidayMap = {},
): string | null {
  if (!input.patientLabel?.trim()) return '환자를 선택해 주세요';
  if (!input.dueDate) return '요청시한을 입력해 주세요';

  // ★ 화면에서 달력을 막아 둔 것만으로는 부족합니다 (설계서 §5.3 결정 2)
  if (today) {
    const verdict = checkDueDate(input.dueDate, today, dueDatePolicy, holidays);
    if (!verdict.selectable) return verdict.reason ?? '고를 수 없는 요청시한입니다';
  }
  if (input.items.length === 0) return '보철물을 하나 이상 선택해 주세요';

  // ★ 아날로그는 아직 준비 중입니다 (2026-10-15). 화면에서 뺐지만 저장할 때도 봅니다
  if (!isOrderable(input.orderType)) return '아날로그 주문은 아직 준비 중입니다 — 모델리스로 넣어 주세요';

  /*
    ★★ FlowTemp(자동 출력 제품)가 들면 모델리스뿐입니다 (2026-10-15).
      스캔으로 설계해 치과 프린터로 뽑는 제품이라, 아날로그로 들어오면
      설계할 스캔이 없고 수거요청은 헛걸음이 됩니다. 화면이 막지만
      저장할 때도 봅니다 — 화면만 믿으면 막힌 게 아닙니다.
  */
  const locked = lockedOrderType(
    input.items.map((i) => Boolean(catalog.find((t) => t.code === i.typeCode)?.autoPipeline)),
  );
  if (locked && (input.orderType ?? 'modelless') !== locked) {
    // ★ 제품 이름은 표에서 읽습니다 — 이름을 바꿔도 이 말이 따라갑니다
    const name =
      catalog.find((t) => t.autoPipeline && input.items.some((i) => i.typeCode === t.code))?.name ??
      '자동 출력 제품';
    return `${name} 는 모델리스 주문으로만 넣을 수 있습니다`;
  }

  const seen = new Map<number, Placement[]>();

  for (const item of input.items) {
    // 실제 있는 치아인가
    if (!isValidTooth(item.tooth)) {
      return `${item.tooth} 는 존재하지 않는 치식 번호입니다`;
    }

    // 종류에 그 재료를 붙일 수 있는가
    if (!isValidCombination(catalog, item.typeCode, item.materialCode)) {
      return `${item.tooth}번 — 선택한 종류와 재료가 맞지 않습니다`;
    }

    // 인레이 폰틱은 현실에 없습니다
    if (item.isPontic && item.typeCode === 'inlay') {
      return `${item.tooth}번 — 인레이는 폰틱이 될 수 없습니다`;
    }

    // 인레이는 잇몸에 닿는 부위가 없어 치은포셀린이 붙지 않습니다
    if (item.hasGingival && !allowsGingival(catalog, item.typeCode, item.materialCode)) {
      return `${item.tooth}번 — 이 제품에는 핑크 포셀린을 붙일 수 없습니다`;
    }

    // 임플란트는 모델이 필요합니다
    if (requiresImplantModel(catalog, item.typeCode) && !item.isPontic) {
      if (!item.implantManufacturer || !item.implantType) {
        return `${item.tooth}번 — 임플란트 제조사와 타입을 선택해 주세요`;
      }
    }

    /*
      ★ 쉐이드는 필수입니다. 화면만 믿고 있었습니다 (2026-08-12 발견).

        치아를 얹을 때는 화면이 막고 있었지만, 저장 단계에는 아무 검사가
        없었습니다. 실제로 8/7~8/10 주문 다섯 건에 쉐이드가 비어 있습니다 —
        그 관문이 서기 전에 들어온 것들입니다.

        기공소는 색을 모르면 만들 수 없습니다. 색이 빈 채로 넘어가면
        전화가 오거나, 짐작으로 만들어 리메이크가 됩니다.

      ★ 색을 안 내는 제품은 묻지 않습니다 (커스텀 어버트먼트 등).
        폰틱도 묻지 않습니다 — 옆 이의 색을 따라갑니다.
    */
    if (
      requiresShade(catalog, item.typeCode, item.materialCode) &&
      !item.isPontic &&
      !item.shadeCervical
    ) {
      return `${item.tooth}번 — 쉐이드를 선택해 주세요`;
    }

    // 쉐이드가 그 체계에 있는 값인가
    if (item.shadeSystem) {
      for (const shade of [item.shadeCervical, item.shadeIncisal]) {
        if (shade && !isValidShade(item.shadeSystem, shade)) {
          return `${item.tooth}번 — ${shade} 는 선택한 쉐이드 체계에 없습니다`;
        }
      }
    }

    // 한 치아에 몇 개까지, 어떤 조합인가
    const placement: Placement = {
      typeCode: item.typeCode,
      materialCode: item.materialCode,
      autoPipeline: Boolean(catalog.find((t) => t.code === item.typeCode)?.autoPipeline),
    };
    const existing = seen.get(item.tooth) ?? [];

    if (existing.length >= MAX_PER_TOOTH) {
      return `${item.tooth}번 — 한 치아에는 최대 ${MAX_PER_TOOTH}개까지입니다`;
    }

    if (existing.length === 1 && !isAllowedPair(existing[0], placement)) {
      return `${item.tooth}번 — 함께 등록할 수 없는 조합입니다`;
    }

    if (existing.some((p) => p.typeCode === placement.typeCode && p.materialCode === placement.materialCode)) {
      return `${item.tooth}번 — 같은 보철이 두 번 들어 있습니다`;
    }

    seen.set(item.tooth, [...existing, placement]);
  }

  /*
    ★★ FlowTemp 는 같은 치아의 최종 크라운과 함께만 (사용자 결정 2026-10-15, 과금 1안).
      화면도 알려 주지만 저장할 때 막습니다.
  */
  const unpaired = unpairedAutoTooth(
    input.items.map((i) => ({
      tooth: i.tooth,
      typeCode: i.typeCode,
      isPontic: Boolean(i.isPontic),
      autoPipeline: Boolean(catalog.find((t) => t.code === i.typeCode)?.autoPipeline),
    })),
  );
  /*
    ★★ 더는 막지 않습니다 (과금 2안, 사용자 결정 2026-10-21).
      짝 없는 FlowTemp 는 임시치아 값(제품가)을 받고, 짝이 있으면 정산에서 0원이 됩니다
      (repositories/billing 의 pairedAutoTeeth). 여기서는 알아만 둡니다 — 화면 안내는
      NewOrderForm 이 합니다.
  */
  void unpaired;

  return null;
}

// ---------- 저장 ----------

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  const supabase = await createClient();

  // 내가 누구인지, 어느 치과 소속인지
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: '로그인이 필요합니다' };

  const { data: membership } = await supabase
    .from('memberships')
    .select('org_id, organizations(org_type)')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .maybeSingle();

  const org = membership?.organizations as { org_type: string } | undefined;
  if (!membership || (org?.org_type !== 'clinic' && org?.org_type !== 'design_center')) {
    return { ok: false, error: '치과 또는 디자인센터만 주문을 등록할 수 있습니다' };
  }

  // ★ 검증을 로그인 확인 뒤로 옮겼습니다.
  //   요청시한 규칙이 '누가 넣는가' 에 따라 다릅니다 —
  //   디자인센터는 오늘부터 고를 수 있습니다.
  //   화면이 보낸 값이 아니라 세션으로 정해야 치과가 우회하지 못합니다.
  const catalog = await getProsthesisCatalog({ includeInactive: true });
  const problem = validateOrder(
    input,
    catalog,
    todayInKst(),
    org.org_type === 'design_center' ? 'free' : 'standard',
    await getHolidayMap(),
  );
  if (problem) return { ok: false, error: problem };

  // ★ 전부 FlowTemp 면 '임시치아' 종류 (과금 2안, 2026-10-22) — 센터 손이 안 가는 주문
  const orderType = effectiveOrderType(
    input.orderType ?? 'modelless',
    input.items.map((i) => Boolean(catalog.find((t) => t.code === i.typeCode)?.autoPipeline)),
  );

  const owners = await resolveOwners(supabase, membership.org_id, org.org_type, input);
  if ('error' in owners) return { ok: false, error: owners.error };

  /*
    ★ 같은 스캔으로 같은 치아·같은 제품을 이미 주문했으면 **한 번 세웁니다** (사용자 결정 2026-12-07).
      화면이 창으로 묻고, 치과가 「그래도 하나 더 등록」 을 누르면 allowSameScan 으로 다시 옵니다.
      스캐너에서 케이스를 '복제' 해 두 번 보내면 주문이 둘이 되고, 둘 다 완료되면
      정산에 두 건으로 잡힙니다 (12월 2일·12월 7일).

    ★ **치과만** 세웁니다. 디자인센터 등록은 묻지 않습니다.
    ★ 주문번호를 받기 **전**입니다 — 막힌 주문이 번호를 먹지 않습니다.
  */
  if (org.org_type === 'clinic' && !input.allowSameScan) {
    const same = await findSameScanBefore(supabase, owners.clinicOrgId, input, todayInKst());
    if (same) {
      return {
        ok: false,
        error: sameScanMessage(same.orderNo),
        sameScan: {
          orderId: same.orderId,
          orderNo: same.orderNo,
          teeth: sameTeeth(
            same.items,
            input.items.map((i) => ({ tooth: i.tooth, typeCode: i.typeCode })),
          ),
        },
      };
    }
  }

  // 주문번호 발급
  const { data: orderNo, error: noError } = await supabase.rpc('next_order_no');
  if (noError || !orderNo) {
    return { ok: false, error: '주문번호를 만들지 못했습니다' };
  }

  // ★ 환자 표시값은 화면이 보낸 문자열을 쓰지 않고 DB 에서 다시 만듭니다.
  //   실명과 마스킹 값이 어긋나면 기공소에 실명이 새기 때문입니다. (설계서 §8.5)
  const labels = await buildPatientLabels(supabase, input, owners.clinicOrgId);
  if (!labels) return { ok: false, error: '환자를 찾을 수 없습니다' };

  // ★ 음수·소수·터무니없는 값이 와도 그대로 넣지 않습니다
  const planned = Math.max(0, Math.floor(input.plannedFileCount ?? 0));

  // ★ 주문을 만들기 **전에** 옵션을 정합니다 — 목록을 못 읽으면 아무것도 쓰지 않습니다
  const orderOptions = await loadOrderOptions(supabase, input.options);
  if (!orderOptions) return { ok: false, error: OPTIONS_UNREAD };

  // 주문 만들기
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .insert({
      order_no: orderNo,
      clinic_org_id: owners.clinicOrgId,
      design_org_id: owners.designOrgId,
      patient_id: input.patientId ?? null,
      patient_label: labels.plain,
      patient_label_masked: labels.masked,
      order_type: orderType,
      /*
        ★★ 올릴 파일이 있으면 **업로드중**으로 시작합니다 (§3-3).
          10개 중 8개만 올라간 주문이 '접수' 로 서면 디자인센터가
          그것을 정상으로 보고 작업을 시작합니다 — 빠진 둘이
          무엇이었는지는 아무도 모릅니다.

        ★ 넘어가는 것은 사람이 아니라 마지막 파일입니다
          (order_files 트리거).
      */
      status: planned > 0 ? 'uploading' : 'received',
      // ★ 임시치아만 주문은 오늘이 시한입니다 — 몇 분 뒤 나오는 것이라 (2026-10-22)
      due_date: orderType === 'temp' ? todayInKst() : input.dueDate,
      notes: input.notes ?? null,
      created_by: user.id,
      received_at: new Date().toISOString(),
    })
    .select('id, order_no')
    .single();

  if (orderError || !order) {
    return { ok: false, error: `주문 저장에 실패했습니다: ${orderError?.message}` };
  }

  // 항목 만들기 — 같은 치아의 두 번째는 slot 2
  const slotCount = new Map<number, number>();

  const rows = input.items.map((item) => {
    const slot = (slotCount.get(item.tooth) ?? 0) + 1;
    slotCount.set(item.tooth, slot);

    return {
      order_id: order.id,
      tooth_number: item.tooth,
      slot,
      type_code: item.typeCode,
      material_code: item.materialCode,
      is_pontic: item.isPontic ?? false,
      shade_system: item.shadeSystem ?? null,
      shade_cervical: item.shadeCervical ?? null,
      shade_incisal: item.shadeIncisal ?? null,
      implant_manufacturer: item.implantManufacturer ?? null,
      implant_type: item.implantType ?? null,
      implant_size: item.implantSize ?? null,
      implant_screw: item.implantScrew ?? null,
      implant_option: item.implantOption ?? null,
      has_gingival: item.hasGingival ?? false,
    };
  });

  const { data: savedItems, error: itemError } = await supabase
    .from('order_items')
    .insert(rows)
    .select('id, tooth_number, slot, type_code, material_code, is_pontic');

  if (itemError || !savedItems) {
    // 주문만 남으면 안 되므로 되돌립니다
    // ★ 사용자 열쇠의 delete 는 0줄을 지우고 조용했습니다 — 실제로 치우고, 못 치우면 알립니다 (2026-11-30)
    const left = await dropOrderShell(order.id);
    return { ok: false, error: `보철물 저장에 실패했습니다: ${itemError?.message}${left}` };
  }

  // 브릿지 묶음 저장 — 못 넣으면 주문을 되돌리고 알립니다 (2026-11-24, 제작옵션과 같은 처리)
  const bridgeFailure = await saveBridges(supabase, order.id, savedItems, input, catalog);
  if (bridgeFailure) {
    const left = await dropOrderShell(order.id);
    return { ok: false, error: `브릿지 연결 저장에 실패했습니다: ${bridgeFailure}${left}` };
  }

  // 제작옵션 저장 (명세서 §4.2.8)
  const optionRows = Object.entries(orderOptions).map(([groupId, valueId]) => ({
    order_id: order.id,
    option_group_id: groupId,
    option_value_id: valueId,
  }));

  if (optionRows.length > 0) {
    /*
      ★ 못 넣으면 **조용히 넘어가지 않습니다** (2026-11-18).
        전에는 결과를 안 봤습니다. 옵션 없는 주문이 남아도 아무도 몰랐습니다.
        보철물 저장이 실패했을 때와 같이 주문을 되돌리고 알립니다.
    */
    const { error: optionError } = await supabase.from('order_options').insert(optionRows);
    if (optionError) {
      const left = await dropOrderShell(order.id);
      return { ok: false, error: `제작옵션 저장에 실패했습니다: ${optionError.message}${left}` };
    }
  }

  /*
    ★ 아날로그는 인상체를 가지러 가야 합니다 (사용자 결정 2026-08-13 —
      "아날로그는 주문시 수거요청으로 가야해. 실제 임프로 작업을 진행하니깐").

      모델리스는 스캔 파일만 건너오지만 아날로그는 **실물이 움직입니다.**
      주문을 넣는 순간 수거요청이 함께 서야, 기공소가 무엇을 기다리는지
      화면에 남습니다. 규칙은 domain/order-type 이 쥡니다.

    ★ 기공소는 아직 정해지지 않았습니다.
      lab_org_id 를 비워 둡니다 — 디자인센터가 배정하는 순간
      pickup_fill_lab 트리거가 채워 줍니다. 그래야 그 기공소가
      수거완료를 누를 수 있습니다.
  */
  await openOrderTypeExtras(supabase, {
    orderId: order.id,
    orderType: input.orderType ?? 'modelless',
    clinicOrgId: owners.clinicOrgId,
    actorOrgId: membership.org_id,
    actorUserId: user.id,
  });

  /*
    ★ FlowTemp 가 들었으면 **지금** 출력 작업 줄을 엽니다 (2026-10-15).
      전에는 STL 이 올라올 때 열려서, 설계하는 7분 동안 치과 화면에
      보여 줄 것이 없었습니다. 이제 넣자마자 '디자인' 칸에 섭니다.
  */
  await syncAutoJob(order.id, owners.clinicOrgId, autoTeeth(input, catalog));

  // 디자인센터에 접수 알림 (설계서 Q-7 ①)
  await publishOrderCreated({
    orderId: order.id,
    actorOrgId: membership.org_id,
    actorUserId: user.id,
    // ★ 임시치아만 주문은 센터에 안 알립니다 — 센터가 손댈 게 없습니다 (2026-10-22)
    kind: orderType === 'temp' ? 'temp' : 'new',
  });

  return { ok: true, orderId: order.id, orderNo: order.order_no };
}

/**
 * 목록에 찍을 환자 표시값 두 벌을 만듭니다.
 *   plain  — 치과 · 디자인센터가 봅니다 (실명)
 *   masked — 기공소가 봅니다 (김*수)
 *
 * 환자를 고르지 않은 주문은 기공소에 알려줄 것이 없으므로 비공개로 둡니다.
 */
/**
 * 이 주문이 어느 치과의 것이고 어느 디자인센터가 맡는가.
 *
 * ★ 치과가 보낸 clinicOrgId 는 버립니다.
 *   그대로 믿으면 치과 A 가 치과 B 이름으로 주문을 넣어
 *   남의 정산에 금액을 얹을 수 있습니다.
 *
 * ★ 디자인센터는 자기 거래처만, 그것도 거래중인 곳만 됩니다.
 *   RLS 가 한 번 더 막지만(order_insert), 거기서 걸리면 사용자에게
 *   "저장 실패" 만 보입니다. 여기서 걸러야 이유를 말해 줄 수 있습니다.
 */
/**
 * 주문 종류가 딸고 오는 것들을 세웁니다 — 딱지와 수거요청.
 *
 * ★ 실패해도 주문을 되돌리지 않습니다.
 *   주문은 이미 들어왔습니다. 수거요청 하나 때문에 되돌리면 사람이
 *   같은 주문을 다시 넣어야 합니다. 대신 서버 로그에 남깁니다 —
 *   조용히 사라지면 "왜 수거가 안 뜨지" 를 아무도 못 찾습니다.
 */
async function openOrderTypeExtras(
  supabase: Awaited<ReturnType<typeof createClient>>,
  args: {
    orderId: string;
    orderType: OrderType;
    clinicOrgId: string;
    actorOrgId: string;
    actorUserId: string;
  },
): Promise<void> {
  const setup = setupForOrderType(args.orderType);
  if (!setup.issue && !setup.pickup) return;

  if (setup.issue) {
    const { error } = await supabase.from('order_issues').insert({
      order_id: args.orderId,
      issue_type: setup.issue,
      opened_by_org_id: args.actorOrgId,
      reason: setup.issueReason || null,
    });

    if (error) console.error('[order] 주문 종류 딱지 실패', error);
  }

  if (setup.pickup) {
    const { error } = await supabase.from('pickup_requests').insert({
      clinic_org_id: args.clinicOrgId,
      // ★ 기공소는 배정될 때 트리거가 채웁니다 (pickup_fill_lab)
      lab_org_id: null,
      order_id: args.orderId,
      kind: setup.pickup,
      status: 'open',
      memo: setup.pickupMemo,
      requested_by_user_id: args.actorUserId,
    });

    if (error) console.error('[order] 수거요청 생성 실패', error);
  }
}

/**
 * 종류를 바꿔 저장했을 때 앞서 세운 것을 거둡니다.
 *
 * ★ 이미 가져간 수거는 안 건드립니다.
 *   기공소가 인상체를 받아 온 뒤에 치과가 종류를 바꿨다고 그 기록을
 *   지우면, 물건이 어디 있는지 아무도 모르게 됩니다. 아직 안 가져간
 *   것만 취소합니다.
 */
async function closeOrderTypeExtras(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
  before: OrderType,
): Promise<void> {
  const setup = setupForOrderType(before);

  if (setup.issue) {
    await supabase
      .from('order_issues')
      .update({ resolved_at: new Date().toISOString() })
      .eq('order_id', orderId)
      .eq('issue_type', setup.issue)
      .is('resolved_at', null);
  }

  if (setup.pickup) {
    await supabase
      .from('pickup_requests')
      .update({ status: 'cancelled' })
      .eq('order_id', orderId)
      .eq('kind', setup.pickup)
      .eq('status', 'open');
  }
}

/**
 * 이 치과가 최근에 같은 스캔으로 같은 것을 주문했는지 찾습니다.
 *
 * ★ 지운 주문·취소된 주문은 안 봅니다 — 잘못 넣은 것을 지우고 다시 넣을 수 있어야 합니다.
 * ★ 읽다가 틀어지면 **막지 않습니다.** 이 검사가 고장 났다고 주문을 못 넣으면 안 됩니다.
 *   대신 로그에 남깁니다.
 */
async function findSameScanBefore(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicOrgId: string,
  input: CreateOrderInput,
  today: string,
): Promise<ExistingScanOrder | null> {
  const sizes: (number | null | undefined)[] = [...(input.plannedScanSizes ?? [])];

  if (input.incomingScanId) {
    const { data: scan, error } = await supabase
      .from('incoming_scans')
      .select('file_size, files')
      .eq('id', input.incomingScanId)
      .maybeSingle();

    if (error) {
      console.error('[same-scan] 올라온 스캔을 읽지 못했습니다', error.message);
      return null;
    }

    const row = scan as { file_size: number | null; files: { size?: number }[] | null } | null;
    const listed = (row?.files ?? []).map((f) => f?.size);
    // 파일 목록이 없던 옛 줄은 통짜 크기 하나
    sizes.push(...(listed.length > 0 ? listed : [row?.file_size]));
  }

  const scanSizes = usableSizes(sizes);
  if (scanSizes.length === 0) return null;

  const since = new Date(`${today}T00:00:00+09:00`);
  since.setDate(since.getDate() - SAME_SCAN_DAYS);

  const { data, error } = await supabase
    .from('orders')
    .select(
      'id, order_no, order_files(kind, file_size, deleted_at), order_items(tooth_number, type_code)',
    )
    .eq('clinic_org_id', clinicOrgId)
    .is('deleted_at', null)
    .neq('status', 'cancelled')
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[same-scan] 지난 주문을 읽지 못했습니다', error.message);
    return null;
  }

  type Row = {
    id: string;
    order_no: string;
    order_files: { kind: string; file_size: number | null; deleted_at: string | null }[] | null;
    order_items: { tooth_number: number; type_code: string }[] | null;
  };

  const existing: ExistingScanOrder[] = ((data ?? []) as unknown as Row[]).map((o) => ({
    orderId: o.id,
    orderNo: o.order_no,
    scanSizes: usableSizes(
      (o.order_files ?? []).filter((f) => f.kind === 'scan' && !f.deleted_at).map((f) => f.file_size),
    ),
    items: (o.order_items ?? []).map((i) => ({ tooth: i.tooth_number, typeCode: i.type_code })),
  }));

  return findSameScanOrder(
    { scanSizes, items: input.items.map((i) => ({ tooth: i.tooth, typeCode: i.typeCode })) },
    existing,
  );
}

async function resolveOwners(
  supabase: Awaited<ReturnType<typeof createClient>>,
  myOrgId: string,
  myOrgType: string,
  input: CreateOrderInput,
): Promise<{ clinicOrgId: string; designOrgId: string } | { error: string }> {
  if (myOrgType === 'design_center') {
    const target = input.clinicOrgId;
    if (!target) return { error: '어느 치과의 주문인지 골라 주세요' };

    const { data: clinic } = await supabase
      .from('organizations')
      .select('id, status, org_type')
      .eq('id', target)
      .is('deleted_at', null)
      .maybeSingle();

    const found = clinic as { status: string; org_type: string } | null;

    // RLS 는 남의 치과를 0행으로 막습니다 — 오류가 아니라 '없음' 으로 옵니다
    if (!found || found.org_type !== 'clinic') {
      return { error: '거래처 치과가 아닙니다' };
    }
    if (found.status !== 'active') {
      return { error: '거래중지된 치과에는 새 주문을 넣을 수 없습니다' };
    }

    const { data: partnership } = await supabase
      .from('partnerships')
      .select('id')
      .eq('from_org_id', target)
      .eq('to_org_id', myOrgId)
      .eq('relation', 'clinic_design')
      .eq('status', 'active')
      .maybeSingle();

    if (!partnership) return { error: '이 치과와 거래 관계가 없습니다' };

    return { clinicOrgId: target, designOrgId: myOrgId };
  }

  // 치과 계정 — 언제나 자기 소속입니다
  const { data: partnership } = await supabase
    .from('partnerships')
    .select('to_org_id')
    .eq('from_org_id', myOrgId)
    .eq('relation', 'clinic_design')
    .eq('status', 'active')
    .maybeSingle();

  if (!partnership) return { error: '연결된 디자인센터가 없습니다' };

  return {
    clinicOrgId: myOrgId,
    designOrgId: (partnership as { to_org_id: string }).to_org_id,
  };
}

async function buildPatientLabels(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: CreateOrderInput,
  clinicOrgId: string,
): Promise<{ plain: string; masked: string } | null> {
  if (!input.patientId) {
    return { plain: input.patientLabel.trim(), masked: '(비공개)' };
  }

  // ★ 그 치과의 환자여야 합니다.
  //   디자인센터는 모든 거래처 치과의 환자를 읽을 수 있어(patient_select),
  //   그대로 두면 남의 치과 환자가 붙을 수 있습니다.
  const { data: patient } = await supabase
    .from('patients')
    .select('name, name_masked, chart_no')
    .eq('id', input.patientId)
    .eq('clinic_org_id', clinicOrgId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!patient) return null;

  return {
    plain: `${patient.name} (${patient.chart_no})`,
    masked: `${patient.name_masked} (${patient.chart_no})`,
  };
}

/**
 * 브릿지는 화면에서 받지 않고 규칙으로 다시 계산합니다.
 * 화면과 저장 결과가 어긋날 수 없게 하려는 것입니다.
 *
 * ★ 못 넣으면 **까닭을 돌려줍니다** (2026-11-24). 다 됐으면 빈 글자.
 *   전에는 결과를 안 봤습니다. 묶음이 빠진 채 저장되면 브릿지가 낱개 크라운으로
 *   보이고, 청구서도 한 줄이 아니라 낱개로 나갑니다 — 그런데 아무 말도 없었습니다.
 * ★ 묶음 줄만 들어가고 멤버가 안 들어가면 그 **빈 묶음을 지웁니다.** 남겨 두면
 *   치아 없는 브릿지가 됩니다.
 */
async function saveBridges(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
  savedItems: Array<{
    id: string;
    tooth_number: number;
    slot: number;
    type_code: string;
    material_code: string;
    is_pontic: boolean;
  }>,
  input: CreateOrderInput,
  catalog: ProsthesisCatalog,
): Promise<string> {
  const placements: ToothPlacement[] = savedItems.map((row) => ({
    tooth: row.tooth_number,
    typeCode: row.type_code,
    materialCode: row.material_code,
    isPontic: row.is_pontic,
  }));

  const bridges = computeBridges(placements, input.severedKeys ?? [], catalog);

  for (const bridge of bridges) {
    const { data: saved, error: bridgeError } = await supabase
      .from('order_bridges')
      .insert({ order_id: orderId, created_by_rule: true })
      .select('id')
      .single();

    if (bridgeError || !saved) return bridgeError?.message ?? '묶음 줄이 들어가지 않았습니다';

    const memberIds = savedItems
      .filter(
        (row) =>
          row.type_code === bridge.typeCode &&
          row.material_code === bridge.materialCode &&
          bridge.teeth.includes(row.tooth_number),
      )
      .map((row) => ({ bridge_id: saved.id, order_item_id: row.id }));

    if (memberIds.length > 0) {
      const { error: memberError } = await supabase.from('order_bridge_members').insert(memberIds);
      if (memberError) {
        await supabase.from('order_bridges').delete().eq('id', saved.id);
        return memberError.message;
      }
    }
  }

  return '';
}

// ---------- 수정 ----------

type Row = Record<string, unknown>;

/**
 * 이 주문에 붙일 제작옵션. 목록을 못 읽으면 null.
 *
 * ★ 화면이 보낸 것에 빠진 그룹은 기본값으로 채웁니다 (domain/production-option).
 * ★ **주문을 만들기 전에** 부릅니다 — 못 읽었으면 아무것도 쓰지 않고 돌려보냅니다.
 */
export async function loadOrderOptions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  chosen: Record<string, string> | undefined,
): Promise<Record<string, string> | null> {
  const { data, error } = await supabase
    .from('production_option_groups')
    .select('id, production_option_values(id, is_default, sort_order)');
  if (error || !data) return null;

  const groups = (data as { id: string; production_option_values: { id: string; is_default: boolean; sort_order: number }[] | null }[]).map(
    (g) => ({
      id: g.id,
      values: [...(g.production_option_values ?? [])]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((v) => ({ id: v.id, isDefault: v.is_default })),
    }),
  );

  return resolveOrderOptions(groups, chosen);
}

export const OPTIONS_UNREAD = '제작옵션 목록을 읽지 못해 저장하지 않았습니다. 잠시 뒤 다시 해 주세요';

interface OrderSpecSnapshot {
  items: Row[];
  bridges: Row[];
  members: Row[];
  options: Row[];
}

/** 고치기 전의 항목·브릿지·옵션 — 새것을 못 넣으면 이것으로 되돌립니다 */
async function snapshotOrderSpec(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
): Promise<OrderSpecSnapshot | null> {
  const [items, bridges, options] = await Promise.all([
    supabase.from('order_items').select('*').eq('order_id', orderId),
    supabase.from('order_bridges').select('*').eq('order_id', orderId),
    supabase.from('order_options').select('*').eq('order_id', orderId),
  ]);

  if (items.error || bridges.error || options.error) return null;

  const bridgeIds = ((bridges.data ?? []) as Row[]).map((b) => b.id as string);
  const members =
    bridgeIds.length > 0
      ? await supabase.from('order_bridge_members').select('*').in('bridge_id', bridgeIds)
      : { data: [] as Row[], error: null };
  if (members.error) return null;

  return {
    items: (items.data ?? []) as Row[],
    bridges: (bridges.data ?? []) as Row[],
    members: (members.data ?? []) as Row[],
    options: (options.data ?? []) as Row[],
  };
}

/**
 * 고치기 전으로 되돌립니다. 다 돌아갔으면 true.
 *
 * ★ 같은 id 로 다시 넣습니다 — 브릿지 멤버가 항목 id 를 가리키기 때문입니다.
 * ★ 항목이 먼저입니다. 항목이 안 돌아가면 나머지는 넣을 곳이 없습니다.
 */
async function restoreOrderSpec(
  supabase: Awaited<ReturnType<typeof createClient>>,
  before: OrderSpecSnapshot,
): Promise<boolean> {
  if (before.items.length === 0) return true;

  // ★ 이미 있는 줄은 건너뜁니다 (2026-11-18) — 지우다 만 채로 되돌릴 때 남아 있는 줄과 부딪히지 않게
  const skip = { ignoreDuplicates: true };

  const items = await supabase.from('order_items').upsert(before.items, skip);
  if (items.error) return false;

  let ok = true;
  if (before.bridges.length > 0) {
    ok = !(await supabase.from('order_bridges').upsert(before.bridges, skip)).error && ok;
  }
  if (before.members.length > 0) {
    ok = !(await supabase.from('order_bridge_members').upsert(before.members, skip)).error && ok;
  }
  if (before.options.length > 0) {
    ok = !(await supabase.from('order_options').upsert(before.options, skip)).error && ok;
  }
  return ok;
}

/**
 * 고치기 전의 항목·브릿지·옵션을 걷어 냅니다. 다 걷혔으면 빈 문자열, 아니면 까닭.
 *
 * ★★ **지워졌는지를 셉니다** (2026-11-18, 조용히 넘어가는 자리 훑기).
 *   전에는 세 줄을 지우라고만 하고 결과를 안 봤습니다. 하나라도 안 지워진 채로
 *   새 항목을 넣으면 **옛것과 새것이 같이 남습니다.**
 * ★ 문지기에 막힌 지우기는 오류가 아니라 '0줄' 로 옵니다. 그래서 오류만 보지 않고
 *   지워진 줄 수를 고치기 전 것과 맞춰 봅니다.
 * ★ 덜 지워졌으면 지운 것을 되돌리고 돌려보냅니다.
 */
async function clearOrderSpec(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
  before: OrderSpecSnapshot,
): Promise<string> {
  const steps = [
    { table: 'order_bridges', key: 'id', expected: before.bridges.length },
    { table: 'order_items', key: 'id', expected: before.items.length },
    { table: 'order_options', key: 'option_group_id', expected: before.options.length },
  ] as const;

  for (const step of steps) {
    const { data, error } = await supabase.from(step.table).delete().eq('order_id', orderId).select(step.key);
    const removed = (data ?? []).length;

    if (error || removed !== step.expected) {
      const restored = await restoreOrderSpec(supabase, before);
      const why = error?.message ?? `${step.expected}줄 중 ${removed}줄만 지워졌습니다`;
      return restored
        ? `주문을 고치지 못했습니다. 주문은 고치기 전 그대로입니다: ${why}`
        : `★ 주문을 고치다 멈췄고 고치기 전으로 되돌리지 못했습니다. 이 화면을 닫지 말고 다시 저장해 주세요: ${why}`;
    }
  }

  return '';
}

export interface UpdateOrderInput extends CreateOrderInput {
  orderId: string;
}

export type UpdateOrderResult = { ok: true } | { ok: false; error: string };

/**
 * 주문 사양을 고칩니다. (설계서 §2.1 C-4 — 2026-08-11 확정 A안)
 *
 * ★ 접수 상태에서만 됩니다.
 *   재스캔에서는 파일만 바꿉니다 — 디자인센터가 요청한 것은 파일이지
 *   사양이 아닌데, 몰래 사양이 바뀌면 그대로 잘못 만듭니다.
 *   화면에서도 막지만 여기서 다시 봅니다 (설계서 §5.3 결정 2).
 *
 * ★ 항목은 고치지 않고 지웠다 다시 넣습니다.
 *   치아 하나를 빼고 둘을 더하는 식의 변경을 일일이 맞춰 넣으려면
 *   slot 번호와 브릿지 묶음이 어긋나기 쉽습니다. 통째로 다시 만들면
 *   저장 결과가 늘 화면과 같습니다.
 */
export async function updateOrder(input: UpdateOrderInput): Promise<UpdateOrderResult> {
  const catalog = await getProsthesisCatalog({ includeInactive: true });

  const supabase = await createClient();

  /*
    ★ auth.getUser() 대신 getSession 입니다.
      같은 요청 안에서 이미 물어본 것을 또 묻지 않습니다 (React cache).
      게다가 섹터가 필요합니다 — 디자인센터는 단계를 안 가립니다.
  */
  const session = await getSession();
  if (!session) return { ok: false, error: '로그인이 필요합니다' };

  // RLS 가 관련 조직만 읽게 해 줍니다 — 여기서는 상태만 다시 봅니다
  const { data: current } = await supabase
    .from('orders')
    .select('status, patient_id, clinic_org_id, order_type, due_date')
    .eq('id', input.orderId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!current) return { ok: false, error: '주문을 찾을 수 없습니다' };

  /*
    ★★ **요청시한을 안 바꿨으면 날짜를 다시 따지지 않습니다** (사용자 신고 2026-11-13 —
      "화면이 멈춘 줄 알았어").

      전에는 고칠 때마다 '오늘 기준 최소 납기' 로 다시 검사했습니다. 주문한 다음 날
      메모 한 줄만 고쳐도 원래 날짜가 최소 납기보다 앞이라 저장이 막혔습니다 —
      주문할 때는 맞던 날짜입니다. 날짜를 **바꿀 때만** 규칙을 봅니다.
    ★ 바꿀 때의 규칙은 등록과 같습니다 — 디자인센터는 오늘부터, 치과는 최소 납기부터.
      누가 로그인했는지로 정합니다 (화면이 보낸 값이 아닙니다).
  */
  const dueUnchanged = sameDueDate(input.dueDate, current.due_date as string | null);
  const problem = validateOrder(
    input,
    catalog,
    dueUnchanged ? undefined : todayInKst(),
    session.orgType === 'design_center' ? 'free' : 'standard',
    await getHolidayMap(),
  );
  if (problem) return { ok: false, error: problem };

  const status = current.status as OrderStatus;
  // ★ 디자인센터는 단계를 안 가립니다 (사용자 결정 2026-08-12)
  if (!canEditSpec(status, session.orgType ?? undefined)) {
    return {
      ok: false,
      error:
        status === 'rescan'
          ? '재스캔 상태에서는 파일만 바꿀 수 있습니다. 사양을 바꾸려면 주문을 취소하고 새로 넣어 주세요'
          : '이미 작업이 시작되어 고칠 수 없습니다',
    };
  }

  // 환자 표시값은 화면 문자열을 믿지 않고 DB 에서 다시 만듭니다.
  // 치과는 옮길 수 없으므로 원래 주문의 치과로 환자를 좁힙니다
  const labels = await buildPatientLabels(supabase, input, current.clinic_org_id as string);
  if (!labels) return { ok: false, error: '환자를 찾을 수 없습니다' };

  // ★ 고친 뒤 항목이 전부 FlowTemp 면 '임시치아', 크라운이 생기면 보통 주문 (2026-10-22)
  const afterType = effectiveOrderType(
    input.orderType ?? 'modelless',
    input.items.map((i) => Boolean(catalog.find((t) => t.code === i.typeCode)?.autoPipeline)),
  );

  const { error: headError } = await supabase
    .from('orders')
    .update({
      patient_id: input.patientId ?? null,
      patient_label: labels.plain,
      patient_label_masked: labels.masked,
      order_type: afterType,
      due_date: afterType === 'temp' ? todayInKst() : input.dueDate,
      notes: input.notes ?? null,
    })
    .eq('id', input.orderId);

  if (headError) {
    return { ok: false, error: `저장하지 못했습니다: ${headError.message}` };
  }

  /*
    ★ 종류를 바꾸면 수거요청도 따라가야 합니다 (2026-08-13).
      모델리스로 넣었다가 아날로그로 고치는 일이 실제로 생깁니다.
      여기를 빼먹으면 인상체를 보내 놓고 아무도 가지러 안 갑니다 —
      규칙을 한 군데만 두면 반드시 어긋납니다 (재스캔이 그랬습니다).
  */
  const beforeType = (current.order_type as OrderType | null) ?? 'modelless';

  if (beforeType !== afterType) {
    if (needsTeardown(beforeType, afterType)) {
      await closeOrderTypeExtras(supabase, input.orderId, beforeType);
    }

    await openOrderTypeExtras(supabase, {
      orderId: input.orderId,
      orderType: afterType,
      clinicOrgId: current.clinic_org_id as string,
      actorOrgId: session.orgId ?? '',
      actorUserId: session.user.id,
    });
  }

  // ★ 항목·브릿지·옵션을 통째로 갈아끼웁니다.
  //   order_bridges 는 order_id 로 매달려 있어 지우면 멤버도 따라 지워집니다.
  /*
    ★★ **지우기 전에 지금 것을 들고 있습니다** (사고 2026-11-15, ORD-261111-031).
      전에는 먼저 지우고 새로 넣었습니다. 새 항목이 DB 규칙에 걸려 안 들어가면
      지운 것은 그대로 사라져 **보철 항목이 0개인 주문**이 남았습니다 —
      화면에는 "저장에 실패했습니다" 만 떴습니다. 이제 못 넣으면 원래대로 돌려놓습니다.
  */
  // ★ 지우기 전에 옵션 목록부터 — 못 읽으면 손대지 않습니다
  const orderOptions = await loadOrderOptions(supabase, input.options);
  if (!orderOptions) return { ok: false, error: OPTIONS_UNREAD };

  const before = await snapshotOrderSpec(supabase, input.orderId);
  // ★ 지금 것을 못 읽었으면 **지우지 않습니다** — 되돌릴 것이 없는 채로 지우면 같은 사고입니다
  if (!before) return { ok: false, error: '주문의 지금 내용을 읽지 못해 고치지 않았습니다. 잠시 뒤 다시 해 주세요' };

  const clearFailure = await clearOrderSpec(supabase, input.orderId, before);
  if (clearFailure) return { ok: false, error: clearFailure };

  const slotCount = new Map<number, number>();

  const rows = input.items.map((item) => {
    const slot = (slotCount.get(item.tooth) ?? 0) + 1;
    slotCount.set(item.tooth, slot);

    return {
      order_id: input.orderId,
      tooth_number: item.tooth,
      slot,
      type_code: item.typeCode,
      material_code: item.materialCode,
      is_pontic: item.isPontic ?? false,
      shade_system: item.shadeSystem ?? null,
      shade_cervical: item.shadeCervical ?? null,
      shade_incisal: item.shadeIncisal ?? null,
      implant_manufacturer: item.implantManufacturer ?? null,
      implant_type: item.implantType ?? null,
      implant_size: item.implantSize ?? null,
      implant_screw: item.implantScrew ?? null,
      implant_option: item.implantOption ?? null,
      has_gingival: item.hasGingival ?? false,
    };
  });

  const { data: savedItems, error: itemError } = await supabase
    .from('order_items')
    .insert(rows)
    .select('id, tooth_number, slot, type_code, material_code, is_pontic');

  if (itemError || !savedItems) {
    const restored = await restoreOrderSpec(supabase, before);
    return {
      ok: false,
      error: restored
        ? `보철물 저장에 실패했습니다. 주문은 고치기 전 그대로입니다: ${itemError?.message}`
        : `★ 보철물 저장에 실패했고 고치기 전 항목도 되돌리지 못했습니다. 이 화면을 닫지 말고 다시 저장해 주세요: ${itemError?.message}`,
    };
  }

  // ★ 못 넣으면 알립니다 (2026-11-24) — 다시 저장하면 옛것을 지우고 처음부터 다시 넣습니다
  const bridgeFailure = await saveBridges(supabase, input.orderId, savedItems, input, catalog);

  const optionRows = Object.entries(orderOptions).map(([groupId, valueId]) => ({
    order_id: input.orderId,
    option_group_id: groupId,
    option_value_id: valueId,
  }));

  // ★ 못 넣으면 알립니다 (2026-11-18) — 보철물은 이미 새것으로 들어갔으므로 옵션만 다시 저장하면 됩니다
  let optionFailure = '';
  if (optionRows.length > 0) {
    const { error: optionError } = await supabase.from('order_options').insert(optionRows);
    if (optionError) optionFailure = optionError.message;
  }

  // ★ 고치다 FlowTemp 를 넣었으면 줄을 열고, 뺐으면 (아직 디자인 차례일 때만) 닫습니다
  await syncAutoJob(input.orderId, current.clinic_org_id as string, autoTeeth(input, catalog));

  if (bridgeFailure) {
    return {
      ok: false,
      error: `보철물은 고쳤지만 브릿지 연결을 저장하지 못했습니다. 한 번 더 저장해 주세요: ${bridgeFailure}`,
    };
  }

  if (optionFailure) {
    return {
      ok: false,
      error: `보철물은 고쳤지만 제작옵션을 저장하지 못했습니다. 한 번 더 저장해 주세요: ${optionFailure}`,
    };
  }

  return { ok: true };
}

/** 주문서에서 자동 출력 제품(FlowTemp)이 놓인 치식들 */
function autoTeeth(input: CreateOrderInput, catalog: ProsthesisCatalog): number[] {
  return input.items
    .filter((i) => catalog.find((t) => t.code === i.typeCode)?.autoPipeline)
    .map((i) => i.tooth);
}
