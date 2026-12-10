// =========================================================
// 놓을 위치: src/components/order/ModelMakeButton.tsx
//
// "모델" 단추 — 최종 보철 확인용 모델 만들기 (2026-12-10).
//
// ★ exocad 단추와 같은 길입니다. 주소(denflow://model/…)를 미리 받아 두고, 진짜 <a> 로 엽니다 —
//   크롬은 바깥 프로토콜을 클릭 그 순간에만 열어 줍니다 (ExocadSendButton 의 설명).
// ★ 만든 적이 있으면 단추에 ✓ 가 붙습니다 (사용자 2026-12-10 "모델 뽑은 부분은 체크표시가 나왔으면").
//   런처가 끝나며 서버에 한 줄을 남기고, 누른 뒤에는 그 줄이 생길 때까지 몇 초마다 묻습니다.
// ★ 안 된 까닭은 PC 에 뜨는 알림창이 말합니다. 여기는 "만든 적이 있다" 만 보입니다.
// =========================================================

'use client';

import { useEffect, useState } from 'react';
import { getModelMadeAt, issueModelLaunch } from '@/server/actions/exocad';

/** 토큰(10분)보다 짧게 */
const REFRESH_MS = 8 * 60 * 1000;

/** 누른 뒤 이만큼까지 묻습니다 — 모델은 1분쯤, 넉넉히 4분 */
const WAIT_MS = 4 * 60 * 1000;

export default function ModelMakeButton({ orderId, madeAt }: { orderId: string; madeAt: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(madeAt);
  /** 누른 시각. 이 뒤에 적힌 줄이 와야 이번 것이 끝난 것입니다 */
  const [pressedAt, setPressedAt] = useState<number | null>(null);

  useEffect(() => {
    if (pressedAt === null) return;
    let alive = true;
    const timer = setInterval(async () => {
      const got = await getModelMadeAt(orderId);
      if (!alive) return;
      if (got && new Date(got).getTime() >= pressedAt - 5000) {
        setMade(got);
        setPressedAt(null);
      } else if (Date.now() > pressedAt + WAIT_MS) {
        setPressedAt(null);
      }
    }, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pressedAt, orderId]);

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
      onClick={url ? () => setPressedAt(Date.now()) : undefined}
      aria-disabled={!url}
      title={
        error ??
        (!url
          ? '준비 중…'
          : made
            ? `${new Date(made).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 에 모델을 만들었습니다. 누르면 다시 만듭니다.`
            : '이 PC 의 덴플로우 런처가 교합 · 컨택 · 마진 확인용 모델(STL)을 만듭니다. 1분쯤 걸립니다.')
      }
      className="inline-flex h-8 items-center rounded-md border border-[#E8EBF0] bg-white px-2.5 text-[13px] font-bold text-[#1A2130] hover:bg-[#F6F7F9] aria-disabled:opacity-50"
    >
      {made ? <span className="mr-1 text-[#1A7F37]">✓</span> : null}
      모델
      {pressedAt !== null ? <span className="ml-1 font-normal text-[#7C8595]">만드는 중</span> : null}
    </a>
  );
}
