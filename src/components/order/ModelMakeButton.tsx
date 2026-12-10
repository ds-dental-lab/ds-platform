// =========================================================
// 놓을 위치: src/components/order/ModelMakeButton.tsx
//
// "모델" 단추 — 최종 보철 확인용 모델 만들기 (2026-12-10).
//
// ★ exocad 단추와 같은 길입니다. 주소(denflow://model/…)를 미리 받아 두고, 진짜 <a> 로 엽니다 —
//   크롬은 바깥 프로토콜을 클릭 그 순간에만 열어 줍니다 (ExocadSendButton 의 설명).
// ★ 되고 안 되고는 PC 에 뜨는 런처 창이 말합니다. 여기는 알약을 안 둡니다 — 서버에 남는 것이 없습니다.
// =========================================================

'use client';

import { useEffect, useState } from 'react';
import { issueModelLaunch } from '@/server/actions/exocad';

/** 토큰(10분)보다 짧게 */
const REFRESH_MS = 8 * 60 * 1000;

export default function ModelMakeButton({ orderId }: { orderId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const fetchUrl = async () => {
      const r = await issueModelLaunch(orderId);
      if (!alive) return;
      if (r.ok) setUrl(r.url);
      else setError(r.error);
    };
    void fetchUrl();
    const timer = setInterval(fetchUrl, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [orderId]);

  return (
    <a
      href={url ?? undefined}
      aria-disabled={!url}
      title={
        error ??
        (url
          ? '이 PC 의 덴플로우 런처가 열려 교합 · 컨택 · 마진 확인용 모델(STL)을 만듭니다. 1분쯤 걸립니다.'
          : '준비 중…')
      }
      className="inline-flex h-8 items-center rounded-md border border-[#E8EBF0] bg-white px-2.5 text-[13px] font-bold text-[#1A2130] hover:bg-[#F6F7F9] aria-disabled:opacity-50"
    >
      모델
    </a>
  );
}
