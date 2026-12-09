// =========================================================
// 놓을 위치: src/components/billing/BillingBoard.tsx
//
// 정산 탭의 첫 화면 — **한 달을 놓고 거래처마다 한 줄** (2026-12-09).
// (사용자: "정산 탭이 UI 가 너무 복잡하다 · 거래처별 미납과 정산을 날짜별로 쉽게 · 세련되게")
//
// ★ 전에는 셀렉박스 둘(사용자 타입·거래처)이 첫 화면이었습니다. 하나씩 골라 들어가야
//   금액이 보였고, 이번 달 전체를 한눈에 볼 자리가 없었습니다.
// ★ 여기서 **고르는 것은 달과 치과/기공소뿐**입니다. 줄을 누르면 그 거래처의 정산으로 들어갑니다.
// ★ 셈은 domain/invoice 의 boardRows 가 합니다 — 여기는 그리기만.
// ★ 색은 아낍니다. 빨강은 **기한이 지난 돈**에만, 파랑은 누를 수 있는 것에만.
//   단계는 점 하나와 글로 — 색 딱지를 줄줄이 세우면 표가 시끄러워집니다.
// ★ 서버 컴포넌트입니다. 달을 옮기는 것도 링크라 상태가 없습니다.
// =========================================================

import Link from 'next/link';
import {
  BOARD_STAGE_LABEL,
  boardTotal,
  type BoardRow,
  type BoardStage,
} from '@/server/domain/invoice';
import { nextYearMonth, prevYearMonth } from '@/server/domain/billing';

const won = (n: number) => n.toLocaleString('ko-KR');
const md = (iso: string) => `${Number(iso.slice(5, 7))}.${Number(iso.slice(8, 10))}`;

/** 단계 점의 색 — 손이 필요한 쪽이 진하고, 끝난 쪽이 옅습니다 */
const STAGE_DOT: Record<BoardStage, string> = {
  open: 'bg-[#1279E8]',
  closed: 'bg-[#E8912B]',
  issued: 'bg-[#7A5AF8]',
  paid: 'bg-[#12B76A]',
  empty: 'bg-[#D0D5DD]',
};

export interface BillingBoardProps {
  type: 'clinic' | 'lab';
  yearMonth: string;
  /** 오늘이 든 달 — '이번 달' 로 돌아오는 데 씁니다 */
  thisMonth: string;
  rows: BoardRow[];
  /** 놀이터에서 링크의 뿌리를 바꿉니다 */
  basePath?: string;
}

export default function BillingBoard({
  type,
  yearMonth,
  thisMonth,
  rows,
  basePath = '/design/billing',
}: BillingBoardProps) {
  const total = boardTotal(rows);
  const isClinic = type === 'clinic';
  const unpaidWord = isClinic ? '미납' : '미지급';
  const [year, month] = yearMonth.split('-').map(Number);

  const monthHref = (ym: string, t = type) => `${basePath}?type=${t}&ym=${ym}`;
  const partyHref = (id: string) => `${basePath}?type=${type}&party=${id}&ym=${yearMonth}`;

  return (
    <div className="space-y-3">
      {/* ---------- 달 · 치과/기공소 ---------- */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex items-center gap-1">
          <MonthArrow href={monthHref(prevYearMonth(yearMonth))} label="지난 달">
            ‹
          </MonthArrow>
          <h1 className="min-w-[132px] text-center text-[22px] font-extrabold tracking-[-0.03em] text-[#101828] tabular-nums">
            {year}년 {month}월
          </h1>
          <MonthArrow href={monthHref(nextYearMonth(yearMonth))} label="다음 달">
            ›
          </MonthArrow>
          {yearMonth !== thisMonth && (
            <Link
              href={monthHref(thisMonth)}
              className="ml-2 rounded-full border border-[#D0D5DD] px-3 py-1 text-[13px] font-semibold text-[#344054] hover:border-[#1279E8] hover:text-[#1279E8]"
            >
              이번 달
            </Link>
          )}
        </div>

        <div className="ml-auto grid grid-cols-2 gap-1 rounded-lg bg-[#F2F4F7] p-1">
          <TypeTab href={monthHref(yearMonth, 'clinic')} on={isClinic}>
            치과
          </TypeTab>
          <TypeTab href={monthHref(yearMonth, 'lab')} on={!isClinic}>
            기공소
          </TypeTab>
        </div>
      </div>

      {/* ---------- 한 줄 요약 ---------- */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={isClinic ? '이 달 청구' : '이 달 기공료'} value={total.amount} hint={stageHint(total.stages)} />
        <Tile label={isClinic ? '이 달 입금' : '이 달 지급'} value={total.paid} hint="보낸 청구서에 들어온 돈" />
        <Tile label={`이 달 ${unpaidWord}`} value={total.unpaid} hint="보낸 청구서 가운데 남은 돈" />
        <Tile
          label={`쌓인 ${unpaidWord}`}
          value={total.totalUnpaid}
          hint={total.overdue > 0 ? `기한 지남 ₩${won(total.overdue)}` : '기한 지난 것 없음'}
          alert={total.overdue > 0}
        />
      </div>

      {/* ---------- 거래처마다 한 줄 ---------- */}
      <section className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
        {rows.length === 0 ? (
          <p className="px-5 py-16 text-center text-[14px] text-[#98A2B3]">
            {isClinic ? '거래 치과가 없습니다.' : '거래 기공소가 없습니다.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-[14px]">
              <thead>
                <tr className="border-b border-[#EAECF0] text-[12.5px] text-[#667085]">
                  <Th className="pl-5 text-left">{isClinic ? '치과' : '기공소'}</Th>
                  <Th className="text-left">기간</Th>
                  <Th className="text-right">주문</Th>
                  <Th className="text-right">금액</Th>
                  <Th className="text-left">단계</Th>
                  <Th className="text-right">{isClinic ? '입금' : '지급'}</Th>
                  <Th className="text-right">이 달 {unpaidWord}</Th>
                  <Th className="pr-5 text-right">쌓인 {unpaidWord}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.partyOrgId} className="group border-b border-[#F2F4F7] last:border-0 hover:bg-[#F9FAFB]">
                    <td className="py-0 pl-5">
                      <Link
                        href={partyHref(row.partyOrgId)}
                        className="flex items-center gap-2 py-3.5 font-semibold text-[#101828] group-hover:text-[#1279E8]"
                      >
                        {row.partyName}
                        {!row.isActive && (
                          <span className="rounded bg-[#F2F4F7] px-1.5 py-0.5 text-[11.5px] font-medium text-[#667085]">
                            거래중지
                          </span>
                        )}
                        <span aria-hidden className="text-[#D0D5DD] group-hover:text-[#1279E8]">
                          ›
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-3.5 tabular-nums text-[#667085]">
                      {md(row.from)} – {md(row.to)}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-[#475467]">
                      {row.orders > 0 ? row.orders : <Dash />}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums font-semibold text-[#101828]">
                      {row.lines > 0 ? won(row.amount) : <Dash />}
                      {row.unpricedCount > 0 && (
                        <span className="ml-1.5 text-[12px] font-medium text-[#C77700]">단가 미정 {row.unpricedCount}</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5">
                      <span className="inline-flex items-center gap-1.5 text-[13.5px] text-[#344054]">
                        <span className={`h-1.5 w-1.5 rounded-full ${STAGE_DOT[row.stage]}`} />
                        {BOARD_STAGE_LABEL[row.stage]}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-[#475467]">
                      {row.issued ? won(row.paid) : <Dash />}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-[#475467]">
                      {row.issued ? won(row.unpaid) : <Dash />}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right tabular-nums">
                      {row.totalUnpaid > 0 ? (
                        <span className={row.overdue > 0 ? 'font-semibold text-[#B42318]' : 'font-semibold text-[#101828]'}>
                          {won(row.totalUnpaid)}
                        </span>
                      ) : (
                        <Dash />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EAECF0] bg-[#F9FAFB] text-[13.5px] font-semibold text-[#101828]">
                  <td className="py-3 pl-5">합계 {total.parties}곳</td>
                  <td />
                  <td />
                  <td className="px-3 py-3 text-right tabular-nums">{won(total.amount)}</td>
                  <td />
                  <td className="px-3 py-3 text-right tabular-nums">{won(total.paid)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{won(total.unpaid)}</td>
                  <td className={'py-3 pl-3 pr-5 text-right tabular-nums ' + (total.overdue > 0 ? 'text-[#B42318]' : '')}>
                    {won(total.totalUnpaid)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <p className="px-1 text-[12.5px] text-[#98A2B3]">
        금액 단위는 원입니다. 거래처를 누르면 그 달의 세부 내역으로 들어갑니다. 쌓인 {unpaidWord}의 빨간 숫자는 납부기한이 지난 것이 있다는 뜻입니다.
      </p>
    </div>
  );
}

function stageHint(stages: Record<BoardStage, number>): string {
  const parts = (['open', 'closed', 'issued', 'paid'] as BoardStage[])
    .filter((s) => stages[s] > 0)
    .map((s) => `${BOARD_STAGE_LABEL[s]} ${stages[s]}`);
  return parts.length ? parts.join(' · ') : '내역 없음';
}

function Tile({ label, value, hint, alert = false }: { label: string; value: number; hint: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-[#E4E7EC] bg-white px-5 py-4">
      <p className="text-[13px] font-medium text-[#667085]">{label}</p>
      <p className="mt-1.5 text-[24px] font-extrabold leading-none tracking-[-0.03em] text-[#101828] tabular-nums">
        <span className="mr-0.5 text-[15px] font-bold text-[#98A2B3]">₩</span>
        {won(value)}
      </p>
      <p className={'mt-2 truncate text-[12.5px] ' + (alert ? 'font-semibold text-[#B42318]' : 'text-[#98A2B3]')}>{hint}</p>
    </div>
  );
}

function Th({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <th className={'px-3 py-3 font-medium ' + className}>{children}</th>;
}

function Dash() {
  return <span className="text-[#D0D5DD]">—</span>;
}

function MonthArrow({ href, label, children }: { href: string; label: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="grid h-9 w-9 place-items-center rounded-full text-[20px] leading-none text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
    >
      {children}
    </Link>
  );
}

function TypeTab({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={on ? 'page' : undefined}
      className={
        'grid h-8 min-w-[76px] place-items-center rounded-md px-3 text-[13.5px] font-semibold transition-colors ' +
        (on ? 'bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-[#667085] hover:text-[#101828]')
      }
    >
      {children}
    </Link>
  );
}
