// =========================================================
// 놓을 위치: src/app/design/billing/balances/page.tsx
//
// 거래처별 미납 — 나간 청구서와 들어온 돈을 **거래처별로 더한** 표 (2026-12-09).
//
// ★ 새로 적는 것이 없습니다. 입금은 청구 내역에서 청구서마다 적고, 여기는 더해서 보여 주기만 합니다.
// ★ 기간 필터가 없습니다 — "지금까지 얼마 남았나" 를 보는 자리라 **나간 청구서 전부**를 더합니다.
//   달을 좁히면 지난 달의 미납이 조용히 빠집니다.
// ★ 치과와 기공소를 한 표에 섞지 않습니다. 치과는 받을 돈, 기공소는 줄 돈 — 방향이 반대입니다.
// =========================================================

import { requireManagerSector } from '@/server/policies/session';
import { listInvoices } from '@/server/repositories/invoice';
import { todayInKst } from '@/server/domain/week';
import { balancesByParty } from '@/server/domain/invoice';
import BillingTabs from '@/components/billing/BillingTabs';
import BalanceTable from '@/components/billing/BalanceTable';

export const dynamic = 'force-dynamic';

export default async function BalancesPage() {
  await requireManagerSector('design_center');

  const today = todayInKst();
  const invoices = await listInvoices();
  const rows = balancesByParty(invoices, today);

  return (
    <div className="mx-auto max-w-[1400px] space-y-3">
      <BillingTabs active="/design/billing/balances" />
      <BalanceTable
        title="치과 — 받을 돈"
        unpaidLabel="미납"
        rows={rows.filter((r) => r.partyType === 'clinic')}
        empty="발행한 청구서가 없습니다."
      />
      <BalanceTable
        title="기공소 — 줄 돈"
        unpaidLabel="미지급"
        rows={rows.filter((r) => r.partyType === 'lab')}
        empty="발행한 기공료 청구서가 없습니다."
      />
      <div className="pb-10" />
    </div>
  );
}
