// =========================================================
// 놓을 위치: src/app/design/orders/[orderId]/label/page.tsx
//
// 보철 케이스 라벨 인쇄 화면 (사용자 요청 2026-12-08 — "보철 케이스에 붙이고 센터가 뽑아").
//
// ★ 기공의뢰서와 같은 방식 — 단추가 안 보이는 틀(`?bare=1`)에 담아 한 번에 인쇄합니다.
//   주소로 직접 들어오면 미리 봅니다.
// ★ 센터만 (`canPrintCaseLabel`). 주소도 같은 규칙으로 막습니다.
// ★ 지금은 A4 에 실제 크기로 한 장 찍습니다. 라벨 프린터가 오면 globals.css 의
//   `@page case-label` 크기만 라벨 크기로 바꿉니다.
// =========================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireSector } from '@/server/policies/session';
import { getOrderDetail } from '@/server/repositories/order';
import { getProsthesisCatalog } from '@/server/repositories/prosthesis';
import { caseLabel, canPrintCaseLabel, CASE_LABEL_MM } from '@/server/domain/case-label';
import { SITE_URL } from '@/server/domain/site';
import CaseLabelSheet from '@/components/order/CaseLabelSheet';
import AutoPrint from '@/components/billing/AutoPrint';
import PrintButton from '@/components/billing/PrintButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: '케이스 라벨' };

export default async function DesignCaseLabelPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ print?: string; bare?: string }>;
}) {
  await requireSector('design_center');

  const { orderId } = await params;
  const { print, bare } = await searchParams;

  const [order, catalog] = await Promise.all([
    getOrderDetail(orderId),
    // 꺼진 제품도 함께 — 지난 주문이 그 조합을 가리킵니다
    getProsthesisCatalog({ includeInactive: true }),
  ]);

  if (!order || !canPrintCaseLabel(order.roles)) notFound();

  const embedded = bare === '1';
  const label = caseLabel(catalog, order);

  return (
    <div className="mx-auto max-w-[760px]">
      {!embedded && (
        <div className="mb-3 print:hidden">
          <div className="flex items-center gap-2">
            <Link
              href={`/design/orders/${orderId}`}
              className="grid h-9 place-items-center rounded-md border border-[#DDE2EA] px-3.5 text-[13.5px] font-semibold text-[#4A5567] hover:bg-[#F4F6F9]"
            >
              주문으로
            </Link>
            <PrintButton />
          </div>
          <p className="mt-2.5 text-[12.5px] text-[#7C8595]">
            실제 크기 {CASE_LABEL_MM.width} × {CASE_LABEL_MM.height}mm 입니다. 인쇄창에서 배율을 100% 로 두어야 이 크기로 나옵니다.
          </p>
        </div>
      )}

      <div className="case-label-page">
        <CaseLabelSheet label={label} orderUrl={`${SITE_URL}/design/orders/${orderId}`} />
      </div>

      <div className="pb-10 print:hidden" />
      <AutoPrint on={print === '1'} />
    </div>
  );
}
