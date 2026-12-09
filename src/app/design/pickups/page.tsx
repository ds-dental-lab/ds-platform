// =========================================================
// 놓을 위치: src/app/design/pickups/page.tsx
//
// 센터의 수거 화면 — 업체를 불러야 할 곳. (2026-12-09)
// =========================================================

import { requireManagerSector } from '@/server/policies/session';
import { listPickupBoard } from '@/server/repositories/pickup';
import PickupBoard from '@/components/pickup/PickupBoard';
import { todayInKst } from '@/server/domain/week';

export const dynamic = 'force-dynamic';
export const metadata = { title: '수거' };

export default async function DesignPickupsPage() {
  const session = await requireManagerSector('design_center');
  const rows = await listPickupBoard();

  return (
    <div className="mx-auto max-w-[1100px] space-y-5 pb-10">
      <div>
        <h1 className="text-[22px] font-extrabold tracking-[-0.03em] text-[#101828]">수거</h1>
        <p className="mt-1 text-[13.5px] text-[#667085]">
          치과가 요청했거나 주문에 딸려 선 수거입니다. 주소를 복사해 배송 업체에 신청한 뒤 「업체 신청함」 을 눌러 주세요.
        </p>
      </div>
      <PickupBoard rows={rows} viewerOrgId={session.orgId} orderBase="/design/orders" today={todayInKst()} />
    </div>
  );
}
