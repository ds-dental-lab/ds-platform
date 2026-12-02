// =========================================================
// 놓을 위치: src/server/actions/flowtemp-board.ts
//
// 센터 FlowTemp 화면의 목록에서 한 줄 지우기 (사용자 요청 2026-12-02 — "목록 삭제도 만들어줘").
//
// ★★ **이 화면의 목록에서만** 지웁니다. 주문·파일·작업 줄은 그대로입니다.
//   주문을 지우는 일은 주문 상세에 따로 있고 규칙이 다릅니다(접수·재스캔 단계에서만).
//   여기서 주문까지 지우면, 시험 건을 치우려다 정산에 들어갈 주문이 사라집니다.
// ★ 표를 고치지 않고 **사건 한 줄**을 남깁니다(domain_events). 누가 언제 지웠는지가 남고,
//   그 사건을 읽지 않으면 그 줄은 그대로 다시 보입니다 — 되돌릴 길이 열려 있습니다.
// ★ 도는 것·멈춘 것은 못 지웁니다. 손써야 할 건이 화면에서 사라지면 아무도 모릅니다.
// ★ 센터 관리자만. 화면에 문이 있지만 액션은 주소 없이도 불리므로 여기서 다시 봅니다.
// =========================================================

'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSession } from '@/server/policies/session';
import { canSeeMoney, type MemberRole } from '@/server/domain/member';
import { flowBoard, FLOW_HIDDEN_EVENT } from '@/server/repositories/flowtemp-board';
import { canHideFlow, flowView } from '@/server/domain/flowtemp-board';

export type HideFlowResult = { ok: true } | { ok: false; error: string };

export async function hideFlowRow(orderId: string): Promise<HideFlowResult> {
  const session = await getSession();
  if (!session?.orgId || session.orgType !== 'design_center' || !canSeeMoney(session.role as MemberRole | null)) {
    return { ok: false, error: '센터 관리자만 지울 수 있습니다' };
  }

  // 그 센터의 목록에 실제로 있는 줄인지, 지워도 되는 줄인지 다시 읽어 봅니다
  const board = await flowBoard(session.orgId);
  if (!board.ok) return { ok: false, error: '목록을 읽지 못해 지우지 않았습니다. 잠시 뒤 다시 해 주세요' };

  const job = board.jobs.find((j) => j.orderId === orderId);
  if (!job) return { ok: false, error: '목록에 없는 줄입니다. 화면을 새로 고쳐 주세요' };

  const view = flowView(job, board.now);
  if (!canHideFlow(view)) {
    return { ok: false, error: '도는 중이거나 멈춘 건은 목록에서 지울 수 없습니다' };
  }

  const admin = createAdminClient();
  const { error } = await admin.from('domain_events').insert({
    event_type: FLOW_HIDDEN_EVENT,
    aggregate_type: 'order',
    aggregate_id: orderId,
    actor_org_id: session.orgId,
    actor_user_id: session.user.id,
    payload: { orderNo: job.orderNo },
  });
  if (error) return { ok: false, error: `지우지 못했습니다: ${error.message}` };

  revalidatePath('/design/flowtemp');
  return { ok: true };
}
