// =========================================================
// 놓을 위치: src/app/(dev)/playground/billing-board/page.tsx
//
// 정산 월별 현황판을 로그인 없이 눈으로 보는 시연 화면 (2026-12-09).
// ★ 개발에서만 열립니다 ((dev)/layout 이 운영에서 404). 숫자와 이름은 전부 지어낸 것입니다.
// =========================================================

import BillingBoard from '@/components/billing/BillingBoard';
import BillingTabs from '@/components/billing/BillingTabs';
import { boardRows, type BalanceSource, type BoardSource } from '@/server/domain/invoice';

export const dynamic = 'force-dynamic';

const TODAY = '2026-12-09';

function src(id: string, name: string, over: Partial<BoardSource> = {}): BoardSource {
  return {
    partyOrgId: id,
    partyName: name,
    isActive: true,
    closingDay: 1,
    from: '2026-12-01',
    to: '2026-12-31',
    orders: 0,
    lines: 0,
    amount: 0,
    unpricedCount: 0,
    closed: false,
    issued: false,
    ...over,
  };
}

function inv(id: string, ym: string, billed: number, paid: number, due: string): BalanceSource {
  return { partyOrgId: id, partyName: id, partyType: 'clinic', yearMonth: ym, billed, paid, unpaid: billed - paid, overpaid: 0, dueDate: due };
}

const SOURCES: BoardSource[] = [
  src('a', '연세치과', { orders: 14, lines: 22, amount: 1_870_000 }),
  src('b', '미소치과', { orders: 6, lines: 9, amount: 742_000, unpricedCount: 1, closingDay: 26, from: '2026-11-26', to: '2026-12-25' }),
  src('c', '서울바른치과', { orders: 9, lines: 12, amount: 1_024_000, closed: true }),
  src('d', '하늘치과', { orders: 4, lines: 5, amount: 410_000, closed: true, issued: true }),
  src('e', '고운이치과', { orders: 11, lines: 15, amount: 1_335_000, closed: true, issued: true }),
  src('f', '참좋은치과', { isActive: false }),
  src('g', '늘푸른치과'),
];

const INVOICES: BalanceSource[] = [
  inv('d', '2026-12', 410_000, 150_000, '2027-01-10'),
  inv('e', '2026-12', 1_335_000, 1_335_000, '2027-01-10'),
  inv('a', '2026-11', 1_520_000, 1_000_000, '2026-12-05'),
  inv('b', '2026-11', 615_000, 0, '2026-12-20'),
  inv('f', '2026-10', 280_000, 0, '2026-11-10'),
];

export default async function BillingBoardPlayground({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; ym?: string; empty?: string }>;
}) {
  const q = await searchParams;
  const type = q.type === 'lab' ? 'lab' : 'clinic';
  const ym = q.ym ?? '2026-12';
  const rows = q.empty || type === 'lab' ? [] : boardRows(SOURCES, INVOICES, '2026-12', TODAY);

  return (
    <div className="min-h-screen bg-[#F4F6F9] p-6">
      <div className="mx-auto max-w-[1400px] space-y-4">
        <BillingTabs active="/design/billing" />
        <BillingBoard type={type} yearMonth={ym} thisMonth="2026-12" rows={rows} basePath="/playground/billing-board" />
      </div>
    </div>
  );
}
