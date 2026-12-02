'use client';

// =========================================================
// 놓을 위치: src/components/flowtemp/FlowRowActions.tsx
//
// FlowTemp 목록 한 줄의 단추 둘 (사용자 요청 2026-12-02).
//
//   설계 파일   그 주문의 자동 설계 STL 을 내려받습니다
//   지우기      이 목록에서만 그 줄을 지웁니다 (주문·파일은 그대로)
//
// ★ 내려받기는 주문 상세의 파일 목록과 **같은 문**(getOrderFileUrl)을 지납니다 —
//   권한 확인·짧게 사는 주소·열람 기록이 그대로 붙습니다. 길이 둘이면 한쪽만 기록이 빠집니다.
// ★ 지우기는 한 번 더 묻습니다. 무엇이 지워지고 무엇이 남는지를 그 자리에서 말합니다.
// =========================================================

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getOrderFileUrl } from '@/server/actions/order-file';
import { hideFlowRow } from '@/server/actions/flowtemp-board';

const BTN =
  'h-8 whitespace-nowrap rounded-md border px-2.5 text-[12.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8]';

function save(url: string, fileName: string) {
  // 새 탭이 아니라 내려받기로 가야 STL 이 브라우저에 통째로 열리지 않습니다
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export default function FlowRowActions({
  orderId,
  orderNo,
  designFileId,
  canHide,
}: {
  orderId: string;
  orderNo: string;
  /** 설계 파일이 주문에 올라와 있으면 그 파일. 없으면 null */
  designFileId: string | null;
  canHide: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<'file' | 'hide' | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [, startTransition] = useTransition();

  async function download() {
    if (!designFileId) return;
    setError('');
    setBusy('file');
    const result = await getOrderFileUrl(designFileId);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    save(result.url, result.fileName);
  }

  async function hide() {
    setError('');
    setBusy('hide');
    const result = await hideFlowRow(orderId);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setAsking(false);
    startTransition(() => router.refresh());
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {asking ? (
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] text-[#4A5567]">목록에서만 지웁니다. 주문과 파일은 그대로입니다.</span>
          <button
            type="button"
            onClick={hide}
            disabled={busy !== null}
            className={`${BTN} border-[#D64545] bg-[#D64545] text-white hover:bg-[#B93A3A]`}
          >
            {busy === 'hide' ? '지우는 중…' : '지우기'}
          </button>
          <button
            type="button"
            onClick={() => setAsking(false)}
            disabled={busy !== null}
            className={`${BTN} border-[#DDE2EA] bg-white text-[#4A5567] hover:border-[#1A2130]`}
          >
            그만두기
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          {designFileId ? (
            <button
              type="button"
              onClick={download}
              disabled={busy !== null}
              aria-label={`${orderNo} 설계 파일 내려받기`}
              className={`${BTN} border-[#DDE2EA] bg-white text-[#1279E8] hover:border-[#1279E8]`}
            >
              {busy === 'file' ? '받는 중…' : '설계 파일'}
            </button>
          ) : null}
          {canHide ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setAsking(true);
              }}
              disabled={busy !== null}
              aria-label={`${orderNo} 목록에서 지우기`}
              className={`${BTN} border-[#DDE2EA] bg-white text-[#7C8595] hover:border-[#D64545] hover:text-[#A32F2F]`}
            >
              지우기
            </button>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-[12px] font-semibold text-[#A32F2F]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
