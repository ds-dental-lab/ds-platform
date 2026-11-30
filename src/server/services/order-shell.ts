// =========================================================
// 놓을 위치: src/server/services/order-shell.ts
//
// 만들다 만 주문 껍데기를 **실제로** 치웁니다. (2026-11-30)
//
// ★★ 왜 — 주문·리메이크·리페어는 주문 줄을 먼저 만들고 보철물·묶음·옵션을 넣습니다.
//   뒤에서 실패하면 `orders.delete()` 로 무른다고 적어 뒀는데, **orders 에는 지우기 정책이
//   없습니다.** 사용자 열쇠의 delete 는 0줄을 지우고 오류도 안 냅니다. 그래서 화면에는
//   "만들지 않았습니다" 가 뜨는데 접수 칸에는 치식 없는 주문이 남았습니다
//   (2026-11-30 리메이크 6건 — 치과가 다섯을 손으로 지웠습니다).
//
// ★ 관리자 열쇠로 지우고, **몇 줄 지웠는지 봅니다.** 못 지웠으면 그 사실을 돌려줍니다 —
//   부르는 쪽이 사용자에게 그대로 알립니다.
// ★ 방금 만든 것만 지웁니다(10분 안). 주문 id 를 잘못 넘겨도 옛 주문이 사라지지 않습니다.
// =========================================================

import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

const FRESH_MS = 10 * 60 * 1000;

/** 못 치웠을 때 오류 글 뒤에 붙일 말. 치웠으면 빈 글 */
export const SHELL_LEFT = ' (만들다 만 빈 주문이 목록에 남았을 수 있습니다 — 지워 주세요)';

export async function dropOrderShell(orderId: string): Promise<string> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('orders')
      .delete()
      .eq('id', orderId)
      .gte('created_at', new Date(Date.now() - FRESH_MS).toISOString())
      .select('id');

    if (error || !data || data.length !== 1) {
      console.error('[order-shell] 만들다 만 주문을 못 치웠습니다', orderId, error?.message ?? '0줄');
      return SHELL_LEFT;
    }
    return '';
  } catch (error) {
    console.error('[order-shell] 만들다 만 주문을 못 치웠습니다', orderId, error);
    return SHELL_LEFT;
  }
}
