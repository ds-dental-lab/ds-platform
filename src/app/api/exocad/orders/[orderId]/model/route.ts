// =========================================================
// 놓을 위치: src/app/api/exocad/orders/[orderId]/model/route.ts
//
// 런처가 모델을 다 만들고 한 번 알려 주는 곳. (2026-12-10)
//
// ★ 주문 화면의 「모델」 단추 옆 ✓ 가 이 줄에서 나옵니다.
// ★ 문은 exocad 와 같은 토큰입니다 — 단추가 만든 10분짜리. 모델은 1분쯤이라 넉넉합니다.
// ★ 실패는 안 적습니다. 실패는 그 PC 의 알림창이 말하고, 표시는 "만든 적이 있다" 만 뜻합니다.
// =========================================================

import { createAdminClient } from '@/lib/supabase/admin';
import { verifyExocadToken } from '@/server/exocad/token';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const token = new URL(request.url).searchParams.get('t');
  const check = verifyExocadToken(orderId, token);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 401 });

  const admin = createAdminClient();
  const { error } = await admin
    .from('order_model_marks')
    .upsert({ order_id: orderId, made_at: new Date().toISOString() }, { onConflict: 'order_id' });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({ ok: true });
}
