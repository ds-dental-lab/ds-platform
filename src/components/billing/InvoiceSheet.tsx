// =========================================================
// 놓을 위치: src/components/billing/InvoiceSheet.tsx
//
// 청구서 한 장. 화면에서 보고 그대로 인쇄합니다.
//
// ★ 방향이 반대인 두 문서를 한 틀로 찍습니다 (사용자 확정 2026-08-12).
//     디자인센터 → 치과       '청구서'
//     기공소     → 디자인센터  '청구서 (기공료)'
//   금액은 양쪽 다 디자인센터가 정하지만, 문서의 머리는 방향을 따릅니다.
//   기공소 것을 '청구' 로 적으면 주는 쪽이 달라는 문서가 됩니다.
//
// ★ 리메이크도 세부내역에 넣습니다.
//   0원으로 적혀 있어야 "이건 안 받았다" 가 문서로 남습니다.
//   빼 버리면 치과는 그 달에 무엇을 다시 만들었는지 알 수 없습니다.
//
// ★★ 모양을 다시 짰습니다 (2026-12-09, 사용자 "청구서 양식도 깔끔하게").
//   받는 쪽이 먼저 찾는 것은 **누구 앞으로 얼마** 입니다 — 그 둘을 맨 위에 크게 놓고,
//   공급자 정보는 꼬리로 내렸습니다. 굵은 검은 줄과 상자를 걷고 옅은 줄만 남겼습니다.
//   세부내역은 한 표에 죽 늘어놓지 않고 **주문마다 한 덩어리** — 환자·날짜는 한 번만 적고
//   조정은 그 줄 바로 아래에 사유와 함께 적습니다 (따로 있던 '조정 내역' 표는 여기로 들어옴).
//   ★ 내용은 그대로입니다 — 같은 숫자, 같은 줄. PDF(server/pdf/invoice-pdf)도 같이 바꿉니다.
//
// ★ 인쇄용 규칙은 print: 로 답니다.
//   화면의 껍데기(사이드바·버튼)는 인쇄에서 빠지고, 표는 쪽을 넘길 때
//   줄이 잘리지 않게 합니다.
// =========================================================

'use client';

import {
  groupInvoiceLines,
  groupLinesByOrder,
  formatTeeth,
  invoiceFileName,
  type InvoiceParties,
} from '@/server/domain/billing';
import { carryOverMonths, partyLines, type CarryOver } from '@/server/domain/invoice';
import { invoiceFont } from '@/lib/fonts';
import PrintTitle from '@/components/billing/PrintTitle';
import type { Settlement } from '@/server/repositories/billing';
import type { PartnerRow } from '@/server/repositories/partner';

export interface InvoiceSheetProps {
  parties: InvoiceParties;
  /** 청구하는 쪽 */
  issuer: { name: string; bizNo: string | null; ceoName: string | null; address: string | null };
  /** 청구받는 쪽 */
  receiver: PartnerRow | { name: string; bizNo: string | null; ceoName: string | null; address: string | null };
  yearMonth: string;
  settlement: Settlement;
  issuedAt: string | null;
  paidAt: string | null;
  /** 입금 계좌 한 줄 — 치과로 가는 청구서에만 있습니다 */
  bank?: string | null;
  /** 지난달까지의 미납 — 치과로 가는 청구서에만, 있을 때만 (2026-12-09) */
  carryOver?: CarryOver | null;
}

export default function InvoiceSheet({
  parties,
  issuer,
  receiver,
  yearMonth,
  settlement,
  issuedAt,
  paidAt,
  bank,
  carryOver,
}: InvoiceSheetProps) {
  const adjusted = settlement.items.filter((i) => i.adjustment !== 0);
  const remakes = settlement.items.filter((i) => !i.billable);

  /*
    ★ 브릿지는 한 줄로 묶습니다 (사용자 제안 2026-08-12).
      15번 지르코니아 + 16번 폰틱이 이어진 브릿지는 기공소가 한 덩어리로
      만들고 치과가 한 번에 붙입니다. 두 줄로 갈라 놓으면 따로 만든
      두 개로 읽힙니다.

      값은 유닛당 매기지만 그것은 셈하는 방법이지 물건의 단위가 아닙니다.
      몇 본인지·폰틱이 몇인지를 이름에 적어 셈이 보이게 둡니다.

      ★ 저장은 그대로 치식별입니다 (billing_lines). 묶는 것은 읽기용입니다.
  */
  const lines = groupInvoiceLines(settlement.items, (id) => settlement.bridgeOf[id] ?? null);
  const blocks = groupLinesByOrder(lines);
  const unitCount = settlement.products.reduce((n, p) => n + p.count, 0);
  const [year, month] = yearMonth.split('-').map(Number);

  return (
    /*
      ★ 나눔고딕을 여기서만 씌웁니다 (사용자 결정 2026-08-13).
        앱의 나머지는 기계에 있는 글꼴을 씁니다 — 각자 익숙한 글자로
        보면 됩니다. 그런데 **청구서는 거래처에 나가는 문서**라, 받는
        쪽 기계에 따라 줄이 밀리고 숫자 칸이 어긋나면 안 됩니다.
        빌드할 때 받아 우리 서버에 두므로 열 때 구글을 부르지 않습니다.
    */
    <article
      className={`${invoiceFont.className} mx-auto max-w-[860px] bg-white p-10 text-[#1A2130] print:max-w-none print:p-0`}
    >
      {/* 'PDF 로 저장' 의 기본 파일명 — 인쇄하는 동안만 창 제목을 바꿉니다 */}
      <PrintTitle fileName={invoiceFileName(parties.title, receiver.name, yearMonth)} />

      {/* ---------- 머리 — 누구 앞으로, 얼마 ---------- */}
      <header className="flex items-end justify-between gap-6">
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-[#667085]">
            {year}년 {month}월 {parties.title}
          </p>
          <h1 className="mt-1 text-[28px] font-extrabold leading-tight tracking-[-0.04em]">{receiver.name}</h1>
          {/* 한 줄에 다 붙이면 길어 보여 두 줄로 — 대표·사업자번호 / 주소 (화면·PDF 같은 규칙) */}
          <p className="mt-1.5 text-[11.5px] leading-[1.6] text-[#98A2B3]">
            {partyLines(receiver).map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="text-[12px] font-bold text-[#667085]">{parties.amountLabel}</p>
          <p className="mt-0.5 text-[30px] font-extrabold leading-none tracking-[-0.03em] text-[#1279E8] tabular-nums">
            {num(settlement.total)}
            <span className="ml-1 text-[15px] font-bold text-[#1A2130]">원</span>
          </p>
        </div>
      </header>

      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 border-t border-[#E8EBF0] pt-3 text-[11.5px] text-[#667085]">
        <Meta label="정산 기간">
          {settlement.from} ~ {settlement.to}
        </Meta>
        <Meta label="발행일">{day(issuedAt) || '미발행'}</Meta>
        <Meta label="입금">{day(paidAt) || '미입금'}</Meta>
      </p>

      {/* ---------- 한 줄 요약 ---------- */}
      <section className="mt-4 grid grid-cols-4 rounded-lg bg-[#F5F7FA] py-3.5 text-center print:border print:border-[#E8EBF0]">
        <Sum label="보철 합계" value={num(settlement.subtotal)} />
        <Sum
          label={adjusted.length > 0 ? `가격 조정 (${adjusted.length}건)` : '가격 조정'}
          value={settlement.adjustment === 0 ? '0' : signed(settlement.adjustment)}
        />
        <Sum label="수량" value={String(unitCount)} />
        <Sum label={parties.amountLabel} value={num(settlement.total)} strong />
      </section>

      {/* ---------- 이월 미납 — 참고 줄 ----------
          ★ 위의 청구 금액은 이번 달 것 그대로입니다. 지난달까지 덜 들어온 돈은 여기 따로 적습니다.
          ★ 살아 있는 숫자라 기준일을 같이 적습니다 */}
      {carryOver && (
        <section className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-lg border border-[#F3D9B0] bg-[#FFFAF2] px-4 py-2.5 text-[12.5px] print:break-inside-avoid">
          <p>
            <span className="font-bold text-[#B25E09]">이전 미납</span>
            <span className="ml-2 font-extrabold tabular-nums">{num(carryOver.amount)}원</span>
            <span className="ml-2 text-[11.5px] text-[#98A2B3]">
              {carryOverMonths(carryOver.months, yearMonth)} 청구분 · {carryOver.asOf} 기준
            </span>
          </p>
          <p>
            <span className="text-[#667085]">이번 달과 합쳐</span>
            <span className="ml-2 font-extrabold tabular-nums">{num(carryOver.withCurrent)}원</span>
          </p>
        </section>
      )}

      {/* ---------- 품목별 ---------- */}
      <table className="mt-5 w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="border-b border-[#D5DAE1] text-[11.5px] text-[#667085]">
            <Th>품목</Th>
            <Th className="w-[70px] text-right">수량</Th>
            <Th className="w-[120px] text-right">금액</Th>
          </tr>
        </thead>
        <tbody>
          {settlement.products.length === 0 ? (
            <Empty colSpan={3} />
          ) : (
            settlement.products.map((row) => (
              <tr key={row.key} className="border-b border-[#EEF0F3]">
                <Td>{row.label}</Td>
                <Td className="text-right tabular-nums">{row.count}</Td>
                <Td className="text-right tabular-nums">{num(row.amount)}</Td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr className="text-[13px] font-extrabold">
            <Td>합계</Td>
            <Td className="text-right tabular-nums">{unitCount}</Td>
            <Td className="text-right tabular-nums">{num(settlement.total)}</Td>
          </tr>
        </tfoot>
      </table>

      {/* ---------- 상세 주문 내역 — 주문마다 한 덩어리 ---------- */}
      <section className="mt-8">
        <div className="flex items-baseline gap-3 border-b-2 border-[#1A2130] pb-2">
          <h2 className="text-[16px] font-extrabold tracking-[-0.02em]">상세 주문 내역</h2>
          <span className="text-[11.5px] text-[#667085]">
            총 {blocks.length}건 · {settlement.items.length}유닛
          </span>
        </div>

        {blocks.length === 0 ? (
          <p className="py-8 text-center text-[12.5px] text-[#98A2B3]">이 기간에 청구할 건이 없습니다.</p>
        ) : (
          blocks.map((block) => {
            const head = block.lines[0].first;
            const hasAdj = block.lines.some((l) => l.adjustment !== 0);
            return (
              <div
                key={block.orderId}
                className="grid grid-cols-[150px_1fr] gap-4 border-b border-[#E8EBF0] py-3 text-[12.5px] print:break-inside-avoid"
              >
                <div>
                  <p className="font-bold">
                    {head.patientLabel}
                    {head.isRemake && (
                      <span className="ml-1.5 text-[11px] font-bold text-[#C2721B]">재제작 {head.remakeSeq}차</span>
                    )}
                  </p>
                  <p className="mt-1 text-[11px] leading-[1.5] text-[#98A2B3] tabular-nums">
                    접수 {day(head.receivedAt)}
                    <br />
                    배송 {day(head.shippedAt)}
                  </p>
                </div>

                <div>
                  {block.lines.map((line) => (
                    <div key={line.key}>
                      <div className="flex items-baseline gap-3 py-0.5">
                        <span className="min-w-0 flex-1">
                          {line.label}
                          {line.items.some((i) => i.hasGingival) && (
                            <span className="ml-1 text-[#98A2B3]">
                              +핑크 {line.items.filter((i) => i.hasGingival).length}
                            </span>
                          )}
                        </span>
                        {/* 브릿지는 이어서(15-16-17), 낱개는 쉼표로(16, 26) */}
                        <span className="w-[110px] text-[#4A5567] tabular-nums">
                          {formatTeeth(line.teeth, line.isBridge)}
                        </span>
                        <span className="w-[28px] text-right text-[#4A5567] tabular-nums">{line.count}</span>
                        <span className="w-[96px] text-right tabular-nums">
                          {line.first.billable ? num(line.amount) : <span className="text-[#C2721B]">0 (재제작)</span>}
                        </span>
                      </div>
                      {/* ★ 사유가 문서에 남아야 나중에 다툴 일이 없습니다 */}
                      {line.items
                        .filter((i) => i.adjustment !== 0)
                        .map((i) => (
                          <div key={i.itemId} className="flex items-baseline gap-3 py-0.5 text-[11.5px] text-[#667085]">
                            <span className="min-w-0 flex-1 pl-3">
                              조정 · {i.toothNumber}번 · {i.adjustmentReason || '사유 없음'}
                            </span>
                            <span className="w-[96px] text-right tabular-nums">{signed(i.adjustment)}</span>
                          </div>
                        ))}
                    </div>
                  ))}
                  {(block.lines.length > 1 || hasAdj) && (
                    <p className="mt-1 border-t border-dashed border-[#E8EBF0] pt-1 text-right font-extrabold tabular-nums">
                      {num(block.amount)}
                    </p>
                  )}
                </div>
              </div>
            );
          })
        )}

        {remakes.length > 0 && (
          <p className="mt-2 text-[11.5px] text-[#4A5567]">
            재제작 {remakes.length}건은 청구하지 않습니다. 무엇을 다시 만들었는지 남기려고 함께 적었습니다.
          </p>
        )}
      </section>

      {/* ---------- 꼬리 — 보내는 쪽과 입금 계좌 ---------- */}
      <footer className="mt-8 flex items-end justify-between gap-6 border-t border-[#1A2130] pt-4 print:break-inside-avoid">
        <div className="min-w-0">
          <p className="text-[14px] font-extrabold">{issuer.name}</p>
          <p className="mt-1 text-[11.5px] leading-[1.6] text-[#667085]">
            {[issuer.ceoName && `대표 ${issuer.ceoName}`, issuer.bizNo && `사업자번호 ${issuer.bizNo}`].filter(Boolean).join(' · ')}
            {issuer.address && (
              <>
                <br />
                {issuer.address}
              </>
            )}
          </p>
        </div>
        {bank && (
          <div className="shrink-0 text-right">
            <p className="text-[11px] font-bold text-[#98A2B3]">입금 계좌</p>
            <p className="mt-0.5 text-[13.5px] font-extrabold tabular-nums">{bank}</p>
          </div>
        )}
      </footer>

      <p className="mt-4 text-[10.5px] text-[#98A2B3]">
        금액 단위는 원입니다. 이 문서는 DenFlow 에서 자동으로 만들어졌습니다. 금액이 다르면 발행처에 알려 주세요.
      </p>
    </article>
  );
}

// ---------- 조각들 ----------

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span>
      <span className="mr-1.5 text-[#98A2B3]">{label}</span>
      <span className="tabular-nums">{children}</span>
    </span>
  );
}

function Sum({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="border-l border-[#E2E6EC] px-2 first:border-0">
      <p className="text-[11px] font-bold text-[#667085]">{label}</p>
      <p className={'mt-1 text-[15px] tabular-nums ' + (strong ? 'font-extrabold text-[#1279E8]' : 'font-bold')}>{value}</p>
    </div>
  );
}

function Th({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <th className={`whitespace-nowrap px-2 py-2 text-left font-bold ${className}`}>{children}</th>;
}

function Td({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-2 py-2 ${className}`}>{children}</td>;
}

function Empty({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="py-8 text-center text-[#98A2B3]">
        이 기간에 청구할 건이 없습니다.
      </td>
    </tr>
  );
}

function num(value: number): string {
  return value.toLocaleString('ko-KR');
}

/** 조정은 부호를 붙입니다 — 더한 것인지 깎은 것인지 한눈에 */
function signed(value: number): string {
  return (value > 0 ? '+' : '') + value.toLocaleString('ko-KR');
}

function day(value: string | null): string {
  return value ? value.slice(0, 10) : '';
}
