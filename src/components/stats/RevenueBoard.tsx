// =========================================================
// 놓을 위치: src/components/stats/RevenueBoard.tsx
//
// 매출 통계 — 이번 달 매출 · 전월 대비 추이 · 전월 대비 누적 · 품목별 · 거래처별.
// (사용자 시안 2026-12-10 — 다른 ERP 의 운영 통계 화면)
//
// ★ 전부 **배송일** 기준입니다. 위의 접수 통계(접수일 기준)와 잣대가 달라 화면에 적어 둡니다.
// ★ 깎아 준 금액·이월은 안 들어갑니다 — 청구서 합계와 조금 다를 수 있다고 적어 둡니다.
// =========================================================

import {
  inMonth,
  dailySeries,
  compareDay,
  compare,
  tallyProducts,
  tallyClinicSales,
  countOrders,
  won,
  type SaleRow,
} from '@/server/domain/revenue';
import RevenueChart from '@/components/stats/RevenueChart';

export interface RevenueBoardProps {
  /** 보는 달 'YYYY-MM' */
  month: string;
  prevMonth: string;
  /** 오늘 (한국 달력) */
  today: string;
  /** 두 달치 배송 줄 */
  rows: SaleRow[];
}

const CARD = 'rounded-lg border border-[#E8EBF0] bg-white';

export default function RevenueBoard({ month, prevMonth, today, rows }: RevenueBoardProps) {
  const mine = inMonth(rows, month);
  const prev = inMonth(rows, prevMonth);

  const now = dailySeries(rows, month);
  const before = dailySeries(rows, prevMonth);

  const day = compareDay(month, today);
  const cmp = compare(now, before, day);

  const total = mine.reduce((sum, r) => sum + r.amount, 0);
  const unpriced = mine.some((r) => r.unpriced);

  const products = tallyProducts(mine, prev);
  const clinics = tallyClinicSales(mine, prev);

  const monthNo = Number(month.slice(5));
  const prevNo = Number(prevMonth.slice(5));
  const barTop = Math.max(cmp.now, cmp.before, 1);

  const word = cmp.diff > 0 ? '증가' : cmp.diff < 0 ? '감소' : null;
  const tone = cmp.diff < 0 ? 'text-[#D93F3F]' : 'text-[#2F6FED]';

  return (
    <div className="space-y-3.5">
      <div className="grid gap-3.5 lg:grid-cols-[1.25fr_1fr]">
        {/* ---------- 왼쪽: 이번 달 매출 + 추이 ---------- */}
        <div className="space-y-3.5">
          <section className={CARD + ' flex flex-wrap items-baseline gap-x-3 px-5 py-4'}>
            <h2 className="text-[17px] font-bold tracking-tight text-[#2F6FED]">{monthNo}월 매출액</h2>
            <span className="ml-auto text-[13px] text-[#7A8597]">주문 {countOrders(mine).toLocaleString('ko-KR')}건</span>
            <b className="text-[24px] font-extrabold tracking-tight text-[#2F6FED]">{won(total)}</b>
            {unpriced && (
              <p className="w-full pt-1 text-[12.5px] text-[#B5761B]">
                단가를 안 정한 제품이 섞여 있어 실제보다 적습니다
              </p>
            )}
          </section>

          <section className={CARD}>
            <RevenueChart
              now={now}
              before={before}
              nowLabel={`${monthNo}월`}
              beforeLabel={`${prevNo}월`}
              upTo={day}
            />
          </section>
        </div>

        {/* ---------- 오른쪽: 전월 대비 누적 ---------- */}
        <section className={CARD + ' flex flex-col px-5 py-4'}>
          <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">전월 대비 누적 매출</h2>

          <div className="mt-4 flex flex-1 items-stretch gap-4">
            <div className="flex-1 pt-2">
              <p className="text-[15px] text-[#4A5567]">
                {month.slice(2, 4)}년 {monthNo}월 {day}일 기준
              </p>
              <p className="mt-3 text-[24px] font-bold leading-snug tracking-tight text-[#1A2130]">누적 매출액이</p>
              {word ? (
                <>
                  <p className={'text-[26px] font-extrabold leading-snug tracking-tight ' + tone}>
                    {won(Math.abs(cmp.diff))}
                  </p>
                  <p className="text-[22px] font-bold leading-snug tracking-tight text-[#1A2130]">
                    <span className={tone}>{word}</span>하였습니다.
                  </p>
                  {cmp.percent !== null && (
                    <p className={'mt-1.5 text-[16px] font-semibold ' + tone}>
                      ({cmp.percent > 0 ? '+' : ''}
                      {cmp.percent}%)
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[22px] font-bold leading-snug tracking-tight text-[#1A2130]">지난달과 같습니다.</p>
              )}
              <p className="mt-3 text-[12.5px] leading-relaxed text-[#98A2B3]">
                {prevNo}월 {Math.min(day, before.length)}일까지와 견준 값입니다
              </p>
            </div>

            {/* 막대 둘 — 지난 달 · 이번 달 */}
            <div className="flex w-[46%] items-end gap-2.5 border-b border-[#DDE2EA]">
              {(
                [
                  ['지난 달', cmp.before, '#A9C8F8'],
                  ['이번 달', cmp.now, '#2F6FED'],
                ] as const
              ).map(([label, value, color]) => (
                <div key={label} className="flex h-full min-h-[220px] flex-1 flex-col justify-end">
                  <p className="pb-1.5 text-center text-[12.5px] font-semibold" style={{ color: '#2F6FED' }}>
                    {won(value)}
                  </p>
                  <div
                    className="grid place-items-center rounded-t text-[13px] font-semibold text-white"
                    style={{ background: color, height: `${Math.max(6, (value / barTop) * 78)}%` }}
                  >
                    {value / barTop > 0.18 ? label : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* ---------- 품목별 ---------- */}
      <section className={CARD}>
        <div className="flex flex-wrap items-baseline gap-x-3 border-b border-[#E8EBF0] px-5 py-3.5">
          <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">품목별 제작 개수</h2>
          <span className="text-[12.5px] text-[#98A2B3]">괄호는 {prevNo}월 한 달</span>
        </div>

        {products.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13.5px] text-[#98A2B3]">이 달에 배송된 보철이 없습니다</p>
        ) : (
          <div className="overflow-x-auto px-5 pb-3">
            <table className="w-full min-w-[720px] text-[13.5px]">
              <thead>
                <tr className="border-b-2 border-[#2F6FED] text-left text-[12.5px] font-bold text-[#2F4E8C]">
                  <th className="py-2.5 pr-3 font-bold">보철명</th>
                  <th className="py-2.5 pr-3 text-right font-bold">매출액</th>
                  <th className="w-[24%] py-2.5" />
                  <th className="py-2.5 pl-3 text-right font-bold">제작</th>
                  <th className="py-2.5 pl-3 text-right font-bold">신규</th>
                  <th className="py-2.5 pl-3 text-right font-bold">리메이크</th>
                  <th className="py-2.5 pl-3 text-right font-bold">리페어</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.key} className="border-b border-[#EEF1F5] last:border-0">
                    <td className="py-2.5 pr-3 text-[#1A2130]">{p.name}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right">
                      <span className="font-semibold text-[#1A2130]">{won(p.amount)}</span>
                      {p.unpriced && (
                        <span className="ml-1 text-[#B5761B]" title="단가를 안 정한 제품이 섞여 있어 실제보다 적습니다">
                          ＊
                        </span>
                      )}
                      <span className="block text-[11.5px] text-[#98A2B3]">({won(p.prevAmount)})</span>
                    </td>
                    <td className="py-2.5">
                      <Bar share={p.amount / Math.max(1, products[0].amount)} />
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 text-right text-[#1A2130]">
                      {p.made}개
                      <span className="block text-[11.5px] text-[#98A2B3]">({p.prevMade}개)</span>
                    </td>
                    <td className="py-2.5 pl-3 text-right text-[#4A5567]">{p.fresh}개</td>
                    <td className="py-2.5 pl-3 text-right text-[#4A5567]">{p.remakes}개</td>
                    <td className="py-2.5 pl-3 text-right text-[#4A5567]">{p.repairs}개</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ---------- 거래처별 ---------- */}
      <section className={CARD}>
        <div className="flex flex-wrap items-baseline gap-x-3 border-b border-[#E8EBF0] px-5 py-3.5">
          <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">거래처별 매출</h2>
          <span className="text-[12.5px] text-[#98A2B3]">괄호는 {prevNo}월 한 달</span>
        </div>

        {clinics.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13.5px] text-[#98A2B3]">이 달에 배송된 주문이 없습니다</p>
        ) : (
          <div className="overflow-x-auto px-5 pb-3">
            <table className="w-full min-w-[560px] text-[13.5px]">
              <thead>
                <tr className="border-b-2 border-[#2F6FED] text-left text-[12.5px] font-bold text-[#2F4E8C]">
                  <th className="py-2.5 pr-3 font-bold">거래처</th>
                  <th className="py-2.5 pr-3 text-right font-bold">매출액</th>
                  <th className="w-[34%] py-2.5" />
                  <th className="py-2.5 pl-3 text-right font-bold">배송 주문</th>
                </tr>
              </thead>
              <tbody>
                {clinics.map((c) => (
                  <tr key={c.orgId} className="border-b border-[#EEF1F5] last:border-0">
                    <td className="py-2.5 pr-3 text-[#1A2130]">{c.name || '(이름 없음)'}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right">
                      <span className="font-semibold text-[#1A2130]">{won(c.amount)}</span>
                      <span className="block text-[11.5px] text-[#98A2B3]">({won(c.prevAmount)})</span>
                    </td>
                    <td className="py-2.5">
                      <Bar share={c.amount / Math.max(1, clinics[0].amount)} />
                    </td>
                    <td className="py-2.5 pl-3 text-right text-[#4A5567]">{c.orders}건</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="px-1 text-[12.5px] leading-relaxed text-[#98A2B3]">
        매출은 <b className="font-semibold">배송일</b> 기준이고, 그 날의 치과 단가로 셉니다. 리메이크·리페어는 금액 없이
        개수만 셉니다. 깎아 준 금액과 이월은 들어가지 않아 청구서 합계와 조금 다를 수 있습니다.
      </p>
    </div>
  );
}

function Bar({ share }: { share: number }) {
  return (
    <div className="h-[26px] w-full">
      <div
        className="h-full rounded-sm bg-[#CFE0FB]"
        style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
      />
    </div>
  );
}
