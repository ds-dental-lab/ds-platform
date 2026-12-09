// =========================================================
// 놓을 위치: src/components/billing/BalanceTable.tsx
//
// 거래처별 미납 표. 셈은 domain/invoice 의 balancesByParty 가 합니다 — 여기는 그리기만.
//
// ★ 거래처 이름을 누르면 **그 거래처의 청구 내역**으로 갑니다. 입금은 거기서 적습니다.
//   가장 오래된 미납 달부터 이번 달까지를 열어, 안 낸 청구서가 바로 보이게 합니다.
// ★ 빨강은 **기한이 지난 돈**에만 씁니다. 아직 기한 안의 미납까지 빨갛게 칠하면
//   정말 챙겨야 할 줄이 안 보입니다.
// =========================================================

import Link from 'next/link';
import { totalBalance, type PartyBalance } from '@/server/domain/invoice';

const won = (n: number) => `₩${n.toLocaleString('ko-KR')}`;

function invoicesHref(row: PartyBalance): string {
  const q = new URLSearchParams({ name: row.partyName });
  if (row.oldestMonth) q.set('from', row.oldestMonth);
  return `/design/billing/invoices?${q.toString()}`;
}

export default function BalanceTable({
  title,
  unpaidLabel,
  rows,
  empty,
}: {
  title: string;
  unpaidLabel: string;
  rows: PartyBalance[];
  empty: string;
}) {
  const total = totalBalance(rows);

  return (
    <section className="overflow-hidden rounded-lg border border-[#E8EBF0] bg-white">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[#E8EBF0] px-5 py-3.5">
        <h2 className="text-[15px] font-bold tracking-tight text-[#1A2130]">{title}</h2>
        {rows.length > 0 && (
          <p className="text-[13.5px] text-[#4A5567]">
            {unpaidLabel} <b className="tabular-nums text-[#1A2130]">{won(total.unpaid)}</b>
            {total.overdue > 0 && (
              <>
                {' '}
                · 기한 지남 <b className="tabular-nums text-[#B3312C]">{won(total.overdue)}</b>
              </>
            )}
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-10 text-center text-[14px] text-[#98A2B3]">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-[14px]">
            <thead className="bg-[#F8F9FB] text-[13px] text-[#667085]">
              <tr>
                <th className="px-5 py-3 text-left font-medium">거래처</th>
                <th className="px-4 py-3 text-right font-medium">청구서</th>
                <th className="px-4 py-3 text-right font-medium">누적 청구</th>
                <th className="px-4 py-3 text-right font-medium">누적 입금</th>
                <th className="px-4 py-3 text-right font-medium">{unpaidLabel}</th>
                <th className="px-4 py-3 text-right font-medium">기한 지남</th>
                <th className="px-5 py-3 text-left font-medium">가장 이른 납부기한</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F2F5]">
              {rows.map((row) => (
                <tr key={row.partyOrgId} className="hover:bg-[#F8F9FB]">
                  <td className="px-5 py-3">
                    <Link href={invoicesHref(row)} className="font-semibold text-[#1A2130] hover:text-[#1279E8]">
                      {row.partyName}
                    </Link>
                    {row.overpaid > 0 && (
                      <span className="ml-2 text-[12.5px] text-[#C77700]">더 들어온 돈 {won(row.overpaid)}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#4A5567]">
                    {row.invoices}
                    {row.unpaidInvoices > 0 && <span className="text-[#98A2B3]"> · 미완 {row.unpaidInvoices}</span>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#4A5567]">{won(row.billed)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#4A5567]">{won(row.paid)}</td>
                  <td
                    className={
                      'px-4 py-3 text-right font-semibold tabular-nums ' +
                      (row.unpaid > 0 ? 'text-[#1A2130]' : 'text-[#98A2B3]')
                    }
                  >
                    {won(row.unpaid)}
                  </td>
                  <td
                    className={
                      'px-4 py-3 text-right font-semibold tabular-nums ' +
                      (row.overdue > 0 ? 'text-[#B3312C]' : 'text-[#98A2B3]')
                    }
                  >
                    {row.overdue > 0 ? won(row.overdue) : '—'}
                  </td>
                  <td className="px-5 py-3 tabular-nums text-[#4A5567]">{row.oldestDue ?? '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-[#E8EBF0] bg-[#F8F9FB] text-[14px] font-semibold text-[#1A2130]">
              <tr>
                <td className="px-5 py-3">합계 · {total.parties}곳</td>
                <td />
                <td className="px-4 py-3 text-right tabular-nums">{won(total.billed)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{won(total.paid)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{won(total.unpaid)}</td>
                <td className={'px-4 py-3 text-right tabular-nums ' + (total.overdue > 0 ? 'text-[#B3312C]' : '')}>
                  {total.overdue > 0 ? won(total.overdue) : '—'}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
