// =========================================================
// 놓을 위치: src/components/order/CaseLabelSheet.tsx
//
// 보철 케이스 라벨 한 장 (2026-12-08). 규칙은 domain/case-label.
//
// ★ 크기는 **mm** 로 그립니다. 화면에서 보는 크기와 종이에 찍히는 크기가 같아야
//   케이스에 대 보고 맞는지 알 수 있습니다.
// ★ 검은 글씨와 테두리만. 라벨 프린터는 흑백이고, 옅은 회색은 안 찍힙니다.
// ★ QR 은 **센터의 주문 화면**으로 갑니다. 로그인한 센터 사람만 열립니다 —
//   치과에서 찍어도 주문이 보이지는 않습니다.
// =========================================================

import QRCode from 'qrcode';
import { CASE_LABEL_MM, type CaseLabel } from '@/server/domain/case-label';

export default async function CaseLabelSheet({ label, orderUrl }: { label: CaseLabel; orderUrl: string }) {
  // ★ 못 만들어도 라벨은 나옵니다 — QR 은 덤이고, 글자가 본체입니다
  const qr = await QRCode.toDataURL(orderUrl, { margin: 0, width: 240, errorCorrectionLevel: 'M' }).catch(() => null);

  return (
    <div
      className="case-label flex flex-col overflow-hidden bg-white text-black"
      style={{
        width: `${CASE_LABEL_MM.width}mm`,
        height: `${CASE_LABEL_MM.height}mm`,
        padding: '2.2mm 2.6mm',
        border: '0.3mm solid #000',
        boxSizing: 'border-box',
        fontFamily: 'Pretendard, "Malgun Gothic", sans-serif',
        lineHeight: 1.2,
      }}
    >
      {/* 누구 것인가 — 제일 크게 */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '1.5mm' }}>
        <b
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: '4.2mm',
            fontWeight: 800,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {label.clinic}
        </b>
        {label.mark ? (
          <b style={{ fontSize: '3mm', fontWeight: 800, border: '0.3mm solid #000', padding: '0 1mm' }}>{label.mark}</b>
        ) : null}
      </div>
      <b
        style={{
          marginTop: '0.8mm',
          fontSize: '5mm',
          fontWeight: 800,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {label.patient}
      </b>

      <div style={{ marginTop: '1.2mm', borderTop: '0.2mm solid #000' }} />

      <div style={{ display: 'flex', flex: 1, minHeight: 0, gap: '1.5mm', marginTop: '1.2mm' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {label.lines.map((line) => (
            <span
              key={line}
              style={{ fontSize: '3.1mm', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {line}
            </span>
          ))}
          {label.more > 0 ? <span style={{ fontSize: '2.8mm' }}>외 {label.more}</span> : null}

          <span style={{ marginTop: 'auto', fontSize: '2.8mm', fontWeight: 700 }}>시한 {label.due}</span>
          <span style={{ fontSize: '2.5mm', fontVariantNumeric: 'tabular-nums' }}>{label.orderNo}</span>
        </div>

        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="" style={{ width: '15mm', height: '15mm', alignSelf: 'flex-end', imageRendering: 'pixelated' }} />
        ) : null}
      </div>
    </div>
  );
}
