// =========================================================
// 놓을 위치: src/server/events/pickup.ts
//
// 수거 요청 → 센터 폰 푸시. (2026-12-09)
//
// ★ 종(인앱)은 여기서 안 넣습니다. 표 트리거가 넣습니다
//   (20261209120000_pickup_request_signal.sql) — 화면이 죽어도 종은 남게.
// ★ 실패해도 요청을 되돌리지 않습니다 (events 공통 원칙). 요청은 이미 섰고
//   센터 수거 화면에 보입니다. 이유만 로그에 남깁니다.
// ★ 메일은 안 보냅니다 (사용자 결정 2026-12-09 — 종과 폰 푸시).
// =========================================================

import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendPushToOrgs } from '@/server/events/push';
import { getDesignCenterTargets } from '@/server/repositories/approval-alert';
import { pickupPush, pickupRejectedNotice } from '@/server/domain/pickup';

export async function publishPickupRequested(clinicOrgId: string, memo: string): Promise<void> {
  try {
    const targets = await getDesignCenterTargets();
    if (!targets) return;

    const admin = createAdminClient();
    const { data } = await admin.from('organizations').select('name').eq('id', clinicOrgId).maybeSingle();
    const clinicName = (data as { name: string } | null)?.name ?? '';

    await sendPushToOrgs(new Map([[targets.orgId, pickupPush({ clinicName, memo })]]));
  } catch (error) {
    console.error('[events] 수거 요청 푸시 실패', error);
  }
}

/**
 * 수거 요청을 거절했다고 치과에 알립니다 — 종과 폰 (2026-12-09).
 *
 * ★ 관리자 열쇠로 넣습니다. 주문 없는 수거라 "같은 주문에 매인 사이" 규칙(can_notify)을
 *   못 지납니다. 누가 거절할 수 있는지는 부르는 쪽(services/pickup)이 이미 봤습니다.
 * ★ 실패해도 던지지 않습니다 — 거절은 이미 된 것입니다.
 */
export async function publishPickupRejected(clinicOrgId: string, reason: string): Promise<void> {
  try {
    const notice = pickupRejectedNotice(reason);
    const admin = createAdminClient();

    const { error } = await admin.from('notifications').insert({
      org_id: clinicOrgId,
      channel: 'in_app',
      status: 'sent',
      event_type: 'pickup.rejected',
      title: notice.title,
      body: notice.body,
      link: notice.link,
      payload: {},
    });
    if (error) console.error('[events] 수거 거절 종 알림 실패', error);

    await sendPushToOrgs(new Map([[clinicOrgId, notice]]));
  } catch (error) {
    console.error('[events] 수거 거절 알림 실패', error);
  }
}
