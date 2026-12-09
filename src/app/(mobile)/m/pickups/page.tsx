// =========================================================
// 놓을 위치: src/app/(mobile)/m/pickups/page.tsx
//
// 센터 폰의 수거 화면 — 배송 업체 앱이 폰에 있으니 여기서 복사해 붙여 넣습니다. (2026-12-09)
// =========================================================

import Link from 'next/link';
import { requireManagerSector } from '@/server/policies/session';
import { listPickupBoard } from '@/server/repositories/pickup';
import PickupBoard from '@/components/pickup/PickupBoard';
import { todayInKst } from '@/server/domain/week';

export const dynamic = 'force-dynamic';
export const metadata = { title: '수거' };

export default async function MobilePickupsPage() {
  const session = await requireManagerSector('design_center');
  const rows = await listPickupBoard();

  return (
    <main className="mx-auto min-h-screen max-w-[480px] px-5 pb-10 pt-5">
      <Link href="/m" className="inline-flex items-center gap-1.5 text-[14px] text-[var(--muted)]">
        <span aria-hidden="true">&#8249;</span> 처리할 일
      </Link>
      <h1 className="mb-5 mt-4 text-[23px] font-extrabold tracking-[-0.4px] text-[var(--ink)]">수거</h1>
      <PickupBoard rows={rows} viewerOrgId={session.orgId} orderBase="/m/orders" today={todayInKst()} />
    </main>
  );
}
