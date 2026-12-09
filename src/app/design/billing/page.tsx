// =========================================================
// 놓을 위치: src/app/design/billing/page.tsx
//
// 정산관리 — 거래처 하나의 한 기간을 봅니다.
//
// ★ 기간은 거래처의 정산 기준일이 가릅니다 (2026-08-11 결정).
//   1일 치과의 2026-08 은 08-01~08-31, 26일 치과는 07-26~08-25 입니다.
//   같은 날 배송한 같은 물건이 치과에 따라 다른 달로 갑니다.
//
// ★ 열린 기간은 주문에서 그때그때 셈하고, 마감된 기간은 굳은 줄을 읽습니다.
//   마감한 뒤에 단가를 고치거나 주문을 손대도 지난 청구서는 그대로여야
//   합니다. 읽는 곳을 갈라 두면 그 약속이 저절로 지켜집니다.
// =========================================================

import { requireManagerSector } from '@/server/policies/session';
import { listPartners } from '@/server/repositories/partner';
import {
  getSettlement,
  getClosedSettlement,
  getPeriod,
  listClosedParties,
  listUnsettledParties, billingRangeOf, listPeriodsOfMonth } from '@/server/repositories/billing';
import { listInvoices } from '@/server/repositories/invoice';
import { boardRows, type BoardSource } from '@/server/domain/invoice';
import BillingBoard from '@/components/billing/BillingBoard';
import Link from 'next/link';
import { getProsthesisCatalog } from '@/server/repositories/prosthesis';
import {
  periodRange,
  isValidYearMonth,
  canClosePeriod,
  canIssueInvoice,
  settlementParties,
} from '@/server/domain/billing';
import { todayInKst } from '@/server/domain/week';
import SettlementScreen from '@/components/billing/SettlementScreen';
import BillingTabs from '@/components/billing/BillingTabs';
import BulkClosePanel, { type ClosingGroup } from '@/components/billing/BulkClosePanel';
import type { PartnerRow } from '@/server/repositories/partner';

export const dynamic = 'force-dynamic';

export default async function DesignBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; party?: string; ym?: string }>;
}) {
  await requireManagerSector('design_center');

  const query = await searchParams;
  const all = await listPartners();
  const today = todayInKst();

  const type = query.type === 'lab' ? 'lab' : 'clinic';

  /*
    ★ 고르는 것은 **거른 목록이 아니라 전체**에서 찾습니다.
      감춰진 거래처의 주소로 곧장 들어와도 그 정산은 열려야 합니다 —
      즐겨찾기·청구내역의 링크가 그렇게 옵니다.
  */
  const partner = all.find((p) => p.id === query.party && p.orgType === type) ?? null;

  /*
    ★ 거래중지된 곳은 정산 화면에서 뺍니다 — 정산이 남은 곳만 남깁니다
      (사용자 요청 2026-08-17). 남았는지 세는 것은 끊긴 곳만이라,
      거래중인 곳이 대부분인 평소에는 질의가 거의 안 늘어납니다.
  */
  const unsettled = await listUnsettledParties(all.filter((p) => !p.isActive));
  const parties = settlementParties(all, unsettled, partner?.id ?? null);

  // 아무것도 안 골랐으면 이번 달을 봅니다
  const yearMonth = isValidYearMonth(query.ym ?? '') ? query.ym! : today.slice(0, 7);

  if (!partner) {
    /*
      거래처를 안 골랐을 때가 '마감하러 온 자리' 입니다.
      기준일별로 묶어, 이번 달에 무엇이 남았는지 먼저 보여 줍니다.
    */
    const closedByParty = await listClosedParties(yearMonth);
    const groups = buildClosingGroups(parties, closedByParty, yearMonth, today);

    /*
      ★★ 첫 화면은 **월별 현황판**입니다 (2026-12-09, 사용자 "정산 탭이 너무 복잡하다 · 날짜별로 쉽게").
        전에는 셀렉박스 둘이 먼저 나와, 거래처를 하나씩 골라 들어가야 금액이 보였습니다.
        이제 한 달을 놓고 거래처마다 한 줄 — 누르면 그 거래처의 정산으로 들어갑니다.
      ★ 거래처마다 그 달을 셈합니다(열린 달은 주문에서, 닫힌 달은 굳은 줄에서). 거래처 수만큼
        질의가 늘지만 함께 띄웁니다 — 쉰 곳을 넘어 느려지면 그때 한 번에 읽는 길을 냅니다.
    */
    const shown = parties.filter((p) => p.orgType === type);
    const [catalog, periods, invoices] = await Promise.all([
      getProsthesisCatalog({ includeInactive: true }),
      listPeriodsOfMonth(yearMonth),
      listInvoices(),
    ]);

    const sources: BoardSource[] = await Promise.all(
      shown.map(async (p) => {
        const range = await billingRangeOf(p.id, yearMonth, p.closingDay);
        const period = periods.get(p.id);
        const isClosed = Boolean(period?.closedAt);
        const s = isClosed
          ? await getClosedSettlement(period!.id, range.from, range.to, catalog)
          : await getSettlement(p, range.from, range.to, catalog);

        return {
          partyOrgId: p.id,
          partyName: p.name,
          isActive: p.isActive,
          closingDay: p.closingDay,
          from: range.from,
          to: range.to,
          orders: new Set(s.items.map((i) => i.orderId)).size,
          lines: s.items.length,
          amount: s.total,
          unpricedCount: s.unpricedCount,
          closed: isClosed,
          issued: Boolean(period?.issuedAt),
        };
      }),
    );

    return (
      <div className="mx-auto max-w-[1400px] space-y-4">
        <BillingTabs active="/design/billing" />
        <BillingBoard
          type={type}
          yearMonth={yearMonth}
          thisMonth={today.slice(0, 7)}
          rows={boardRows(sources, invoices, yearMonth, today)}
        />
        {/* ★ 한꺼번에 마감은 현황판 **아래** — 먼저 보고, 그다음 닫습니다 */}
        <BulkClosePanel yearMonth={yearMonth} groups={groups} />
        <div className="pb-10" />
      </div>
    );
  }

  const { from, to } = await billingRangeOf(partner.id, yearMonth, partner.closingDay);

  const [catalog, period] = await Promise.all([
    // 판 지난 제품도 이름을 잃지 않게 꺼진 것까지 가져옵니다
    getProsthesisCatalog({ includeInactive: true }),
    getPeriod(partner.id, yearMonth),
  ]);

  const closed = Boolean(period?.closedAt);

  // ★ 마감된 기간은 굳은 줄에서, 열린 기간은 주문에서
  const settlement = closed
    ? await getClosedSettlement(period!.id, from, to, catalog)
    : await getSettlement(partner, from, to, catalog);

  /*
    ★ 단추는 **발행** 이므로 발행 규칙으로 봅니다 (canIssueInvoice).
      마감 규칙으로 보면 이미 마감된 기간에서 "이미 마감한 기간입니다"
      라며 발행이 잠깁니다 — 실제로 그렇게 만들었다가 잡았습니다.
  */
  const verdict = canIssueInvoice(
    { from, to },
    today,
    closed,
    Boolean(period?.issuedAt),
    settlement.items.length,
  );

  return (
    <div className="mx-auto max-w-[1400px] space-y-3">
      <BillingTabs active="/design/billing" />
      {/* ★ 현황판으로 돌아가는 길 — 들어온 달과 치과/기공소를 그대로 들고 갑니다 */}
      <Link
        href={`/design/billing?type=${type}&ym=${yearMonth}`}
        className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-[#475467] hover:text-[#1279E8]"
      >
        ‹ {Number(yearMonth.slice(0, 4))}년 {Number(yearMonth.slice(5, 7))}월 현황으로
      </Link>
      <SettlementScreen
        parties={parties}
        partner={partner}
        yearMonth={yearMonth}
        settlement={settlement}
        closed={closed}
        paid={Boolean(period?.paidAt)}
        issued={Boolean(period?.issuedAt)}
        closeBlockedReason={verdict.ok ? undefined : verdict.reason}
      />
      <div className="pb-10" />
    </div>
  );
}

/**
 * 기준일이 같은 거래처를 묶습니다.
 *
 * ★ 자기 자신(자사 기공)은 빼고 셉니다 — listPartners 가 이미 뺐습니다.
 *
 * ★ 셀렉박스와 **같은 목록**으로 셉니다 (settlementParties).
 *   끊기 전에 나간 물건은 청구해야 하니 정산이 남은 곳은 들어 있고,
 *   다 끝난 곳은 빠집니다. 다 끝난 곳까지 세면 '12/13 마감' 이 영원히
 *   안 채워집니다 — 남은 하나가 애초에 닫을 것이 없는 곳이라서요.
 */
function buildClosingGroups(
  parties: PartnerRow[],
  closed: Set<string>,
  yearMonth: string,
  today: string,
): ClosingGroup[] {
  const byDay = new Map<number, ClosingGroup>();

  for (const party of parties) {
    const day = party.closingDay;
    let group = byDay.get(day);

    if (!group) {
      const range = periodRange(yearMonth, day);
      const verdict = canClosePeriod(range, today, false);

      group = {
        closingDay: day,
        total: 0,
        closed: 0,
        from: range.from,
        to: range.to,
        blockedReason: verdict.ok ? undefined : verdict.reason,
      };
      byDay.set(day, group);
    }

    group.total += 1;
    if (closed.has(party.id)) group.closed += 1;
  }

  return [...byDay.values()].sort((a, b) => a.closingDay - b.closingDay);
}
