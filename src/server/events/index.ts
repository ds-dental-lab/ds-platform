// =========================================================
// 놓을 위치: src/server/events/index.ts
//
// 이벤트를 남기고, 그것을 구독해 알림을 만듭니다. (설계서 §3.4, §6)
//
// ★ 여기서 실패해도 업무는 되돌리지 않습니다.
//   알림이 안 갔다고 이미 넘어간 주문 상태를 되돌리면 더 큰 사고입니다.
//   대신 실패를 서버 로그에 남깁니다.
//
// ★ 카카오 알림톡(Q-7)은 유료 발송대행사 계약이 필요해 아직 붙이지 않았습니다.
//   'kakao' 로 계획된 알림도 지금은 인앱으로만 저장하고, 나중에
//   sendKakao() 자리에 어댑터를 끼우면 됩니다. 이 파일 밖은 손댈 일이 없습니다.
// =========================================================

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  planStatusNotifications,
  planMessageNotifications,
  resolveRecipients,
  MESSAGE_PREVIEW,
  type RecipientSlot,
} from '@/server/domain/notification';
import type { OrderStatus, Sector } from '@/server/domain/order-status';
import { eventFor, formatTeeth } from '@/server/domain/alimtalk';
import { queueAlimtalk } from '@/server/events/alimtalk';
import type { TemplateVars } from '@/server/domain/alimtalk/template';
import { chatPushPayload } from '@/server/domain/push';
import { sendPushToOrgs } from '@/server/events/push';

export interface OrderStatusChangedEvent {
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
  actorSector: Sector;
  actorOrgId: string;
  actorUserId: string;
  reason?: string | null;
}

/**
 * 상태 변경을 기록하고 알림을 만듭니다.
 * changeOrderStatus 가 상태를 바꾼 직후에 부릅니다.
 */
export async function publishOrderStatusChanged(
  event: OrderStatusChangedEvent,
): Promise<void> {
  try {
    const supabase = await createClient();

    // 알림을 보낼 조직 id 는 주문에 들어 있습니다
    const { data } = await supabase
      .from('orders')
      .select('order_no, patient_label, due_date, clinic_org_id, design_org_id, lab_org_id')
      .eq('id', event.orderId)
      .maybeSingle();

    if (!data) return;

    const order = data as unknown as {
      order_no: string;
      patient_label: string;
      due_date: string | null;
      clinic_org_id: string | null;
      design_org_id: string | null;
      lab_org_id: string | null;
    };

    const { data: saved } = await supabase
      .from('domain_events')
      .insert({
        event_type: 'order.status_changed',
        aggregate_type: 'order',
        aggregate_id: event.orderId,
        actor_org_id: event.actorOrgId,
        actor_user_id: event.actorUserId,
        payload: {
          from: event.from,
          to: event.to,
          reason: event.reason ?? null,
        },
      })
      .select('id')
      .single();

    const plans = planStatusNotifications(event.from, event.to, event.actorSector, {
      orderNo: order.order_no,
      patientLabel: order.patient_label,
      reason: event.reason,
    });

    const orgOf: Record<RecipientSlot, string | null> = {
      clinic: order.clinic_org_id,
      design: order.design_org_id,
      lab: order.lab_org_id,
    };

    const rows = plans
      .map((plan) => ({ plan, orgId: orgOf[plan.to] }))
      // 아직 배정 안 된 기공소처럼, 받을 조직이 없으면 건너뜁니다
      .filter(({ orgId }) => Boolean(orgId))
      .map(({ plan, orgId }) => ({
        org_id: orgId,
        event_id: saved?.id ?? null,
        // 알림톡이 붙기 전까지는 전부 인앱으로 남깁니다
        channel: 'in_app' as const,
        status: 'sent' as const,
        event_type: 'order.status_changed',
        title: plan.title,
        body: plan.body ?? null,
        link: linkFor(plan.to, event.orderId),
        payload: {
          orderId: event.orderId,
          from: event.from,
          to: event.to,
          // 알림톡으로 나갔어야 할 건인지 남겨 둡니다 (나중에 재발송 근거)
          intendedChannel: plan.channel,
        },
      }));

    if (rows.length > 0) {
      await supabase.from('notifications').insert(rows);
    }

    /*
      ★ 알림톡은 인앱과 **따로** 쌓습니다 (2026-08-14).
        인앱은 조직 하나에 한 줄이면 되지만, 알림톡은 사람마다 한 줄이라
        받는 사람도 번호도 다릅니다. 규칙도 다릅니다 — 인앱은 상태가
        바뀔 때마다 넘겨받는 쪽에 가지만, 알림톡은 셋(접수·제작대기·
        재스캔)에만 갑니다.
    */
    const kakao = eventFor(event.from, event.to);

    if (kakao) {
      // ★ 템플릿 변수 — 이름은 알리고에 등록한 것과 같아야 합니다 (domain/alimtalk/template)
      const vars: TemplateVars =
        kakao === 'rescan_requested'
          ? { 주문번호: order.order_no, 환자명: order.patient_label, 사유: event.reason || '스캔을 다시 부탁드립니다', 주문ID: event.orderId }
          : { 주문번호: order.order_no, 환자명: order.patient_label, 요청시한: order.due_date ?? '', 주문ID: event.orderId };
      vars.치식 = await teethLabel(event.orderId);

      await queueAlimtalk(kakao, {
        orderId: event.orderId,
        orderNo: order.order_no,
        patientLabel: order.patient_label,
        clinicOrgId: order.clinic_org_id,
        designOrgId: order.design_org_id,
        labOrgId: order.lab_org_id,
        vars,
      });
    }
  } catch (error) {
    // 업무는 이미 끝났습니다. 알림 실패로 되돌리지 않습니다.
    console.error('[events] 주문 상태 이벤트 처리 실패', error);
  }
}

/**
 * 주문이 새로 등록됐습니다. (Q-7 ① 접수 발생 → 디자인센터)
 *
 * 상태 전이가 아니라 생성이라 따로 둡니다.
 * 리메이크·리페어도 여기를 지나가면 됩니다.
 */
export async function publishOrderCreated(event: {
  orderId: string;
  actorOrgId: string;
  actorUserId: string;
  /**
   * 무슨 주문인가. (2026-08-13)
   *
   * ★ 리메이크는 **새 주문보다 급합니다.**
   *   이미 한 번 만들어 보낸 것이 잘못됐다는 뜻이고, 환자는 이미
   *   한 번 헛걸음했습니다. 같은 제목으로 오면 그 급함이 안 보입니다.
   */
  kind?: 'new' | 'remake' | 'temp';
}): Promise<void> {
  // ★ 임시치아만 주문은 센터가 손댈 게 없어 종을 안 울립니다 (2026-10-22)
  if (event.kind === 'temp') return;
  try {
    const supabase = await createClient();

    const { data } = await supabase
      .from('orders')
      .select('order_no, patient_label, design_org_id, due_date, clinic:organizations!orders_clinic_org_id_fkey(name)')
      .eq('id', event.orderId)
      .maybeSingle();

    const order = data as unknown as {
      order_no: string;
      patient_label: string;
      design_org_id: string | null;
      due_date: string | null;
      clinic: { name: string } | null;
    } | null;

    if (!order?.design_org_id) return;

    /*
      ★ 리메이크는 접수와 **다른 사건**으로 쌓습니다 (사용자 결정 2026-09-07).
        "새 주문" 이라고 보내면 이미 한 번 틀어진 건이 새 건으로 읽힙니다.
        템플릿은 접수와 같고 '리메이크' 표시만 붙습니다 (domain/alimtalk).
    */
    await queueAlimtalk(event.kind === 'remake' ? 'remake_received' : 'order_received', {
      orderId: event.orderId,
      orderNo: order.order_no,
      patientLabel: order.patient_label,
      clinicOrgId: null,
      designOrgId: order.design_org_id,
      labOrgId: null,
      vars: {
        구분: event.kind === 'remake' ? '리메이크' : '새',
        치과명: order.clinic?.name ?? '',
        주문번호: order.order_no,
        환자명: order.patient_label,
        치식: await teethLabel(event.orderId),
        요청시한: order.due_date ?? '',
        주문ID: event.orderId,
      },
    });

    const remake = event.kind === 'remake';
    const eventType = remake ? 'order.remake_requested' : 'order.created';

    const { data: saved } = await supabase
      .from('domain_events')
      .insert({
        event_type: eventType,
        aggregate_type: 'order',
        aggregate_id: event.orderId,
        actor_org_id: event.actorOrgId,
        actor_user_id: event.actorUserId,
        payload: { orderNo: order.order_no },
      })
      .select('id')
      .single();

    await supabase.from('notifications').insert({
      org_id: order.design_org_id,
      event_id: saved?.id ?? null,
      channel: 'in_app',
      status: 'sent',
      event_type: eventType,
      title: remake ? '리메이크가 접수되었습니다' : '새 주문이 접수되었습니다',
      body: `${order.order_no} · ${order.patient_label}`,
      link: `/design/orders/${event.orderId}`,
      payload: { orderId: event.orderId, intendedChannel: 'kakao' },
    });
  } catch (error) {
    console.error('[events] 주문 생성 이벤트 처리 실패', error);
  }
}

/**
 * 리페어가 신청됐습니다. (설계서 §4.5 — 알림은 배정된 기공소에게)
 *
 * 기공소는 이 알림을 보고 택배사에 수거를 수동으로 접수합니다.
 * 그래서 본문에 수거 안내를 함께 넣습니다.
 */
export async function publishRepairRequested(event: {
  repairOrderId: string;
  parentOrderId: string;
  labOrgId: string;
  actorOrgId: string;
  actorUserId: string;
  notes: string;
}): Promise<void> {
  try {
    const supabase = await createClient();

    // ★ 기공소가 이 이름으로 케이스를 찾아 수거합니다 — 가리면 못 찾습니다
    const { data } = await supabase
      .from('orders')
      .select('order_no, patient_label, design_org_id')
      .eq('id', event.repairOrderId)
      .maybeSingle();

    if (!data) return;

    const order = data as unknown as {
      order_no: string;
      patient_label: string;
      design_org_id: string | null;
    };

    const { data: saved } = await supabase
      .from('domain_events')
      .insert({
        event_type: 'order.repair_requested',
        aggregate_type: 'order',
        aggregate_id: event.repairOrderId,
        actor_org_id: event.actorOrgId,
        actor_user_id: event.actorUserId,
        payload: { parentOrderId: event.parentOrderId, notes: event.notes },
      })
      .select('id')
      .single();

    /*
      ★★ **배송 업체는 센터가 부릅니다** (사용자 확정 2026-12-09 — "결과적으로는 센터가 부르는 거야",
        업체는 치과기공물 전문 배송 업체).
        전에는 기공소에 "택배사에 접수해 주세요" 라고 알렸습니다. 그대로 두면 센터 수거 화면에도
        같은 건이 서 있어 **센터와 기공소가 둘 다 기사를 부릅니다.**
          받는 곳(기공소)  물건이 올 것이라는 것과, 받으면 수거완료를 누르라는 것
          센터            업체를 불러야 한다는 것 — 종과 폰 푸시
        자사 제작이면 받는 곳이 곧 센터입니다. 그때는 센터용 한 통만 보냅니다.
    */
    const inHouse = order.design_org_id !== null && order.design_org_id === event.labOrgId;
    const head = `${order.order_no} · ${order.patient_label}\n요청: ${event.notes}\n`;
    const payload = {
      orderId: event.repairOrderId,
      parentOrderId: event.parentOrderId,
      intendedChannel: 'kakao',
    };

    if (!inHouse) {
      await supabase.from('notifications').insert({
        org_id: event.labOrgId,
        event_id: saved?.id ?? null,
        channel: 'in_app',
        status: 'sent',
        event_type: 'order.repair_requested',
        title: '리페어가 접수되었습니다',
        body: head + '보철물은 배송 업체가 가져다 드립니다. 받으신 뒤 수거완료를 눌러 주세요.',
        link: `/lab/orders/${event.repairOrderId}`,
        payload,
      });
    }

    // ★ 센터가 스스로 넣은 리페어도 알립니다 — 넣은 사람과 업체를 부르는 사람이 다를 수 있습니다
    if (order.design_org_id) {
      const { error: bellError } = await supabase.from('notifications').insert({
        org_id: order.design_org_id,
        event_id: saved?.id ?? null,
        channel: 'in_app',
        status: 'sent',
        event_type: 'pickup.requested',
        title: '리페어 수거 — 배송 업체를 불러 주세요',
        body: head.trimEnd(),
        link: '/design/pickups',
        payload,
      });
      if (bellError) console.error('[events] 리페어 수거 종 알림 실패', bellError);

      await sendPushToOrgs(
        new Map([
          [
            order.design_org_id,
            {
              title: '리페어 수거 — 배송 업체를 불러 주세요',
              body: `${order.order_no} · ${order.patient_label}`,
              link: '/m/pickups',
              tag: 'pickup-requested',
            },
          ],
        ]),
      );
    }

    // ★ 알림톡은 센터로 — "수거 요청해 주세요" (사용자 결정 2026-09-07)
    await queueAlimtalk('repair_requested', {
      orderId: event.repairOrderId,
      orderNo: order.order_no,
      patientLabel: order.patient_label,
      clinicOrgId: null,
      designOrgId: order.design_org_id,
      labOrgId: event.labOrgId,
      extra: event.notes ? `요청: ${event.notes}` : undefined,
      vars: {
        주문번호: order.order_no,
        환자명: order.patient_label,
        치식: await teethLabel(event.repairOrderId),
        요청내용: event.notes || '-',
        주문ID: event.repairOrderId,
      },
    });
  } catch (error) {
    console.error('[events] 리페어 이벤트 처리 실패', error);
  }
}

/**
 * 주문 대화에 글이 올라왔습니다. (사용자 결정 2026-08-13)
 *
 * ★ 여기서 실패해도 글은 이미 올라갔습니다.
 *   알림이 안 붙었다고 남의 말을 지우지 않습니다.
 */
export async function publishOrderMessage(event: {
  orderId: string;
  authorOrgId: string;
  authorUserId: string;
  authorSector: Sector;
  authorName: string;
  body: string;
}): Promise<void> {
  try {
    const supabase = await createClient();

    const { data } = await supabase
      .from('orders')
      .select('order_no, patient_label, clinic_org_id, design_org_id, lab_org_id')
      .eq('id', event.orderId)
      .maybeSingle();

    if (!data) return;

    const order = data as unknown as {
      order_no: string;
      patient_label: string;
      clinic_org_id: string | null;
      design_org_id: string | null;
      lab_org_id: string | null;
    };

    const { data: saved } = await supabase
      .from('domain_events')
      .insert({
        event_type: 'order.message',
        aggregate_type: 'order',
        aggregate_id: event.orderId,
        actor_org_id: event.authorOrgId,
        actor_user_id: event.authorUserId,
        payload: { preview: event.body.slice(0, MESSAGE_PREVIEW) },
      })
      .select('id')
      .single();

    const plans = planMessageNotifications(event.authorSector, {
      orderNo: order.order_no,
      patientLabel: order.patient_label,
      body: event.body,
      authorName: event.authorName,
    });

    const orgOf: Record<RecipientSlot, string | null> = {
      clinic: order.clinic_org_id,
      design: order.design_org_id,
      lab: order.lab_org_id,
    };

    // 누가 실제로 받는지는 도메인이 정합니다 (자사 제작 함정이 여기 있습니다)
    const recipients = resolveRecipients(plans, orgOf, event.authorOrgId);

    const rows = recipients.map(({ plan, orgId }) => ({
      org_id: orgId,
      event_id: saved?.id ?? null,
      channel: 'in_app' as const,
      status: 'sent' as const,
      event_type: 'order.message',
      title: plan.title,
      body: plan.body ?? null,
      link: linkFor(plan.to, event.orderId),
      payload: { orderId: event.orderId },
    }));

    if (rows.length > 0) {
      await supabase.from('notifications').insert(rows);
    }

    /*
      ★ 같은 받는이에게 웹푸시도 쏩니다 (2026-08-19).
        종·탭제목·소리는 탭이 보일 때만 삽니다 — 다른 프로그램을 보고
        있으면 폴링 자체가 멈춥니다. 푸시는 그 구멍을 메웁니다.

      ★ 인앱 알림과 내용이 **일부러 다릅니다.**
        인앱은 환자·본문 미리보기를 싣지만, 푸시는 구글·모질라 서버를
        지나 잠금화면까지 가는 글자라 주문번호와 보낸 곳뿐입니다
        (domain/push 가 타입으로 막습니다).
    */
    const payloadByOrg = new Map(
      recipients.map(({ plan, orgId }) => [
        orgId,
        chatPushPayload({
          orderNo: order.order_no,
          authorName: event.authorName || SECTOR_NAME_FALLBACK[event.authorSector],
          link: linkFor(plan.to, event.orderId),
          orderId: event.orderId,
        }),
      ]),
    );

    await sendPushToOrgs(payloadByOrg);
  } catch (error) {
    console.error('[events] 대화 알림 처리 실패', error);
  }
}

/** 받는 쪽 화면 경로가 섹터마다 다릅니다 */
/** 조직 이름이 비었을 때의 대비 — 푸시 제목이 '에서 대화를' 로 시작하면 안 됩니다 */
const SECTOR_NAME_FALLBACK: Record<Sector, string> = {
  clinic: '치과',
  design_center: '디자인센터',
  lab: '기공소',
};

function linkFor(slot: RecipientSlot, orderId: string): string {
  const base: Record<RecipientSlot, string> = {
    clinic: '/clinic/orders',
    design: '/design/orders',
    lab: '/lab/orders',
  };
  return `${base[slot]}/${orderId}`;
}

/**
 * 알림톡 #{치식} — 그 주문의 치아 번호 "11,12,13" (사용자 요청 2026-09-11).
 * ★ 관리자 연결로 읽습니다 — 알림을 부른 사람이 그 주문의 줄을 못 읽는 자리(RLS)여도 값이 비면 안 됩니다.
 * ★ 실패해도 '-' — 알림톡 하나 때문에 업무를 멈추지 않습니다.
 */
async function teethLabel(orderId: string): Promise<string> {
  try {
    const { data } = await createAdminClient().from('order_items').select('tooth_number').eq('order_id', orderId);
    return formatTeeth(((data ?? []) as { tooth_number: number }[]).map((r) => r.tooth_number));
  } catch {
    return '-';
  }
}
