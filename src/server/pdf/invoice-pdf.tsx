// =========================================================
// 놓을 위치: src/server/pdf/invoice-pdf.tsx
//
// 청구서 PDF. (사용자 요청 2026-09-07 — "청구서 보기에서 PDF 다운로드,
// 메일에도 PDF 로 받는 선택권")
//
// ★ 화면의 InvoiceSheet 와 **같은 내용, 같은 순서**입니다 — 머리(받는 곳·
//   금액) → 기간·발행일·입금 → 한 줄 요약 → 품목별 → 상세 주문 내역
//   (주문마다 한 덩어리, 조정은 그 줄 아래) → 보내는 쪽·입금 계좌.
//   한쪽만 고치면 두 문서가 다른 말을 하게 되니, 내용을 바꿀 때는 둘을
//   같이 봅니다. (모양을 다시 짬 2026-12-09 — 사용자 "청구서 양식도 깔끔하게")
//
// ★ 서버에서 만듭니다. 브라우저 인쇄창의 'PDF 로 저장' 은 여백·머리글이
//   기계마다 달라 같은 청구서가 다른 모양으로 남았습니다. 서버가 만들면
//   누가 어디서 받아도 같은 파일입니다.
//
// ★ 글꼴은 Noto Sans KR 을 우리 파일로 심습니다 (public/fonts — Windows 의
//   가변 글꼴에서 한글 음절 전부 + 라틴·기호만 뽑은 정적 2벌, 각 2.4MB).
//   PDF 는 글꼴을 안에 품어야 어디서 열어도 한글이 안 깨집니다.
//   Vercel 에서는 함수 안에 안 넣고(크기) 우리 사이트에서 받아 옵니다 —
//   한 번 받으면 프로세스가 살아 있는 동안 다시 안 받습니다.
// =========================================================

import 'server-only';
import path from 'node:path';
import React from 'react';
import { Document, Page, Text, View, Font, StyleSheet, renderToBuffer } from '@react-pdf/renderer';
import { groupInvoiceLines, groupLinesByOrder, formatTeeth } from '@/server/domain/billing';
import { carryOverMonths } from '@/server/domain/invoice';
import type { InvoiceSheetProps } from '@/components/billing/InvoiceSheet';

const FAMILY = 'NotoSansKR';
let registered = false;

function fontSrc(file: string): string {
  if (process.env.VERCEL) return `https://denflow.kr/fonts/${file}`;
  return path.join(process.cwd(), 'public', 'fonts', file);
}

function ensureFonts() {
  if (registered) return;
  Font.register({
    family: FAMILY,
    fonts: [
      { src: fontSrc('NotoSansKR-Regular.ttf'), fontWeight: 400 },
      { src: fontSrc('NotoSansKR-Bold.ttf'), fontWeight: 700 },
    ],
  });
  // ★ 한글은 하이픈으로 안 끊습니다 — 단어 중간에 '-' 가 끼면 이상합니다
  Font.registerHyphenationCallback((word) => [word]);
  registered = true;
}

const INK = '#1A2130';
const MUTED = '#98A2B3';
const SOFT = '#667085';
const LINE = '#E8EBF0';
const WARN = '#C2721B';
const BLUE = '#1279E8';

const s = StyleSheet.create({
  page: { fontFamily: FAMILY, fontSize: 9.5, color: INK, paddingTop: 36, paddingBottom: 44, paddingHorizontal: 40 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  kicker: { fontSize: 10, fontWeight: 700, color: SOFT },
  name: { marginTop: 3, fontSize: 21, fontWeight: 700, letterSpacing: -0.6 },
  sub: { marginTop: 3, fontSize: 8.5, color: MUTED },
  amountLabel: { fontSize: 9, fontWeight: 700, color: SOFT, textAlign: 'right' },
  amount: { marginTop: 2, fontSize: 23, fontWeight: 700, letterSpacing: -0.4, color: BLUE, textAlign: 'right' },
  metaRow: { flexDirection: 'row', gap: 16, marginTop: 12, paddingTop: 8, borderTopWidth: 1, borderTopColor: LINE, fontSize: 8.5, color: SOFT },
  sums: { flexDirection: 'row', marginTop: 12, backgroundColor: '#F5F7FA', borderRadius: 6, paddingVertical: 10 },
  sum: { flex: 1, alignItems: 'center', borderLeftWidth: 1, borderLeftColor: '#E2E6EC' },
  sumLabel: { fontSize: 8, fontWeight: 700, color: SOFT },
  sumValue: { marginTop: 3, fontSize: 11.5, fontWeight: 700 },
  thead: { flexDirection: 'row', marginTop: 14, borderBottomWidth: 1, borderBottomColor: '#D5DAE1', paddingVertical: 5, fontSize: 8.5, fontWeight: 700, color: SOFT },
  tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: LINE, paddingVertical: 5 },
  tfoot: { flexDirection: 'row', paddingVertical: 6, fontWeight: 700, fontSize: 10 },
  cell: { paddingHorizontal: 4 },
  right: { textAlign: 'right' },
  muted: { color: MUTED },
  h2Row: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 22, paddingBottom: 6, borderBottomWidth: 1.5, borderBottomColor: INK },
  h2: { fontSize: 12.5, fontWeight: 700, letterSpacing: -0.3 },
  block: { flexDirection: 'row', gap: 12, borderBottomWidth: 0.5, borderBottomColor: LINE, paddingVertical: 8 },
  blockLeft: { width: 112 },
  patient: { fontWeight: 700 },
  dates: { marginTop: 3, fontSize: 8, color: MUTED, lineHeight: 1.45 },
  line: { flexDirection: 'row', paddingVertical: 1.5 },
  adj: { flexDirection: 'row', paddingVertical: 1.5, fontSize: 8.5, color: SOFT },
  blockSum: { marginTop: 3, paddingTop: 3, borderTopWidth: 0.5, borderTopColor: LINE, borderTopStyle: 'dashed', textAlign: 'right', fontWeight: 700, paddingRight: 4 },
  empty: { paddingVertical: 18, textAlign: 'center', color: MUTED },
  note: { marginTop: 6, fontSize: 8.5, color: '#4A5567' },
  issuer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 22, paddingTop: 10, borderTopWidth: 1, borderTopColor: INK },
  issuerName: { fontSize: 11, fontWeight: 700 },
  issuerLine: { marginTop: 3, fontSize: 8.5, color: SOFT, lineHeight: 1.5 },
  footer: { position: 'absolute', left: 40, right: 40, bottom: 22, borderTopWidth: 1, borderTopColor: LINE, paddingTop: 6, fontSize: 8, color: MUTED, flexDirection: 'row', justifyContent: 'space-between' },
});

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

function Sum({ label, value, first = false, strong = false }: { label: string; value: string; first?: boolean; strong?: boolean }) {
  return (
    <View style={[s.sum, first ? { borderLeftWidth: 0 } : {}]}>
      <Text style={s.sumLabel}>{label}</Text>
      <Text style={[s.sumValue, strong ? { color: BLUE } : {}]}>{value}</Text>
    </View>
  );
}

export function InvoicePdf(props: InvoiceSheetProps) {
  const { parties, issuer, receiver, yearMonth, settlement, issuedAt, paidAt, bank, carryOver } = props;
  const adjusted = settlement.items.filter((i) => i.adjustment !== 0);
  const remakes = settlement.items.filter((i) => !i.billable);
  const lines = groupInvoiceLines(settlement.items, (id) => settlement.bridgeOf[id] ?? null);
  const blocks = groupLinesByOrder(lines);
  const unitCount = settlement.products.reduce((n, p) => n + p.count, 0);
  const [year, month] = yearMonth.split('-').map(Number);

  // 열 폭 — 화면과 같은 비율
  const P = { count: 50, amount: 90 };
  const D = { teeth: 84, count: 24, amount: 70 };

  const receiverLine = [receiver.ceoName && `대표 ${receiver.ceoName}`, receiver.bizNo, receiver.address]
    .filter(Boolean)
    .join(' · ');
  const issuerLine = [issuer.ceoName && `대표 ${issuer.ceoName}`, issuer.bizNo && `사업자번호 ${issuer.bizNo}`]
    .filter(Boolean)
    .join(' · ');

  return (
    <Document title={`${parties.title} ${receiver.name} ${yearMonth}`} author={issuer.name} language="ko">
      <Page size="A4" style={s.page}>
        {/* ---------- 머리 — 누구 앞으로, 얼마 ---------- */}
        <View style={s.header}>
          <View style={{ flex: 1, paddingRight: 16 }}>
            <Text style={s.kicker}>
              {year}년 {month}월 {parties.title}
            </Text>
            <Text style={s.name}>{receiver.name}</Text>
            {receiverLine ? <Text style={s.sub}>{receiverLine}</Text> : null}
          </View>
          <View>
            <Text style={s.amountLabel}>{parties.amountLabel}</Text>
            <Text style={s.amount}>
              {num(settlement.total)}
              <Text style={{ fontSize: 11, color: INK }}> 원</Text>
            </Text>
          </View>
        </View>

        <View style={s.metaRow}>
          <Text>
            <Text style={s.muted}>정산 기간  </Text>
            {settlement.from} ~ {settlement.to}
          </Text>
          <Text>
            <Text style={s.muted}>발행일  </Text>
            {day(issuedAt) || '미발행'}
          </Text>
          <Text>
            <Text style={s.muted}>입금  </Text>
            {day(paidAt) || '미입금'}
          </Text>
        </View>

        {/* ---------- 한 줄 요약 ---------- */}
        <View style={s.sums}>
          <Sum first label="보철 합계" value={num(settlement.subtotal)} />
          <Sum
            label={adjusted.length > 0 ? `가격 조정 (${adjusted.length}건)` : '가격 조정'}
            value={settlement.adjustment === 0 ? '0' : signed(settlement.adjustment)}
          />
          <Sum label="수량" value={String(unitCount)} />
          <Sum strong label={parties.amountLabel} value={num(settlement.total)} />
        </View>

        {/* ---------- 이월 미납 — 화면(InvoiceSheet)과 같은 줄 ---------- */}
        {carryOver ? (
          <View
            wrap={false}
            style={{
              marginTop: 7,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderWidth: 0.7,
              borderColor: '#F3D9B0',
              backgroundColor: '#FFFAF2',
              borderRadius: 5,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              fontSize: 9,
            }}
          >
            <Text>
              <Text style={{ fontWeight: 700, color: '#B25E09' }}>이전 미납  </Text>
              <Text style={{ fontWeight: 700 }}>{num(carryOver.amount)}원</Text>
              <Text style={[s.muted, { fontSize: 8 }]}>
                {'   '}
                {carryOverMonths(carryOver.months, yearMonth)} 청구분 · {carryOver.asOf} 기준
              </Text>
            </Text>
            <Text>
              <Text style={s.muted}>이번 달과 합쳐  </Text>
              <Text style={{ fontWeight: 700 }}>{num(carryOver.withCurrent)}원</Text>
            </Text>
          </View>
        ) : null}

        {/* ---------- 품목별 ---------- */}
        <View style={s.thead}>
          <Text style={[s.cell, { flex: 1 }]}>품목</Text>
          <Text style={[s.cell, s.right, { width: P.count }]}>수량</Text>
          <Text style={[s.cell, s.right, { width: P.amount }]}>금액</Text>
        </View>
        {settlement.products.length === 0 ? (
          <Text style={s.empty}>이 기간에 청구할 건이 없습니다.</Text>
        ) : (
          settlement.products.map((row) => (
            <View key={row.key} style={s.tr}>
              <Text style={[s.cell, { flex: 1 }]}>{row.label}</Text>
              <Text style={[s.cell, s.right, { width: P.count }]}>{row.count}</Text>
              <Text style={[s.cell, s.right, { width: P.amount }]}>{num(row.amount)}</Text>
            </View>
          ))
        )}
        <View style={s.tfoot}>
          <Text style={[s.cell, { flex: 1 }]}>합계</Text>
          <Text style={[s.cell, s.right, { width: P.count }]}>{unitCount}</Text>
          <Text style={[s.cell, s.right, { width: P.amount }]}>{num(settlement.total)}</Text>
        </View>

        {/* ---------- 상세 주문 내역 — 주문마다 한 덩어리 ---------- */}
        <View style={s.h2Row}>
          <Text style={s.h2}>상세 주문 내역</Text>
          <Text style={{ fontSize: 8.5, color: SOFT }}>
            총 {blocks.length}건 · {settlement.items.length}유닛
          </Text>
        </View>

        {blocks.length === 0 ? (
          <Text style={s.empty}>이 기간에 청구할 건이 없습니다.</Text>
        ) : (
          blocks.map((block) => {
            const head = block.lines[0].first;
            const hasAdj = block.lines.some((l) => l.adjustment !== 0);
            return (
              <View key={block.orderId} style={s.block} wrap={false}>
                <View style={s.blockLeft}>
                  <Text style={s.patient}>
                    {head.patientLabel}
                    {head.isRemake ? <Text style={{ color: WARN, fontSize: 8.5 }}>  재제작 {head.remakeSeq}차</Text> : null}
                  </Text>
                  <Text style={s.dates}>
                    접수 {day(head.receivedAt)}
                    {'\n'}배송 {day(head.shippedAt)}
                  </Text>
                </View>

                <View style={{ flex: 1 }}>
                  {block.lines.map((line) => {
                    const pink = line.items.filter((i) => i.hasGingival).length;
                    return (
                      <View key={line.key}>
                        <View style={s.line}>
                          <Text style={[s.cell, { flex: 1 }]}>
                            {line.label}
                            {pink > 0 ? <Text style={s.muted}> +핑크 {pink}</Text> : null}
                          </Text>
                          <Text style={[s.cell, { width: D.teeth, color: '#4A5567' }]}>
                            {formatTeeth(line.teeth, line.isBridge)}
                          </Text>
                          <Text style={[s.cell, s.right, { width: D.count, color: '#4A5567' }]}>{line.count}</Text>
                          {line.first.billable ? (
                            <Text style={[s.cell, s.right, { width: D.amount }]}>{num(line.amount)}</Text>
                          ) : (
                            <Text style={[s.cell, s.right, { width: D.amount, color: WARN }]}>0 (재제작)</Text>
                          )}
                        </View>
                        {line.items
                          .filter((i) => i.adjustment !== 0)
                          .map((i) => (
                            <View key={i.itemId} style={s.adj}>
                              <Text style={[s.cell, { flex: 1, paddingLeft: 12 }]}>
                                조정 · {i.toothNumber}번 · {i.adjustmentReason || '사유 없음'}
                              </Text>
                              <Text style={[s.cell, s.right, { width: D.amount }]}>{signed(i.adjustment)}</Text>
                            </View>
                          ))}
                      </View>
                    );
                  })}
                  {block.lines.length > 1 || hasAdj ? <Text style={s.blockSum}>{num(block.amount)}</Text> : null}
                </View>
              </View>
            );
          })
        )}

        {remakes.length > 0 && (
          <Text style={s.note}>
            재제작 {remakes.length}건은 청구하지 않습니다. 무엇을 다시 만들었는지 남기려고 함께 적었습니다.
          </Text>
        )}

        {/* ---------- 보내는 쪽과 입금 계좌 ---------- */}
        <View style={s.issuer} wrap={false}>
          <View style={{ flex: 1, paddingRight: 16 }}>
            <Text style={s.issuerName}>{issuer.name}</Text>
            <Text style={s.issuerLine}>
              {issuerLine}
              {issuer.address ? `${issuerLine ? '\n' : ''}${issuer.address}` : ''}
            </Text>
          </View>
          {bank ? (
            <View>
              <Text style={{ fontSize: 8, fontWeight: 700, color: MUTED, textAlign: 'right' }}>입금 계좌</Text>
              <Text style={{ marginTop: 2, fontSize: 10.5, fontWeight: 700, textAlign: 'right' }}>{bank}</Text>
            </View>
          ) : null}
        </View>

        {/* ---------- 꼬리 (쪽마다) ---------- */}
        <View style={s.footer} fixed>
          <Text>금액 단위는 원입니다. 이 문서는 DenFlow 에서 자동으로 만들어졌습니다. 금액이 다르면 발행처에 알려 주세요.</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

/** PDF 바이트. 부르는 쪽(route)이 파일 이름과 헤더를 답니다 */
export async function renderInvoicePdf(props: InvoiceSheetProps): Promise<Buffer> {
  ensureFonts();
  return renderToBuffer(<InvoicePdf {...props} />);
}
