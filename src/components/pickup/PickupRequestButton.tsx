// =========================================================
// 놓을 위치: src/components/pickup/PickupRequestButton.tsx
//
// 치과 HOME 의 「수거 요청」 단추. (2026-12-09)
//
// ★ 치과는 배송 업체에 직접 신청하지 못합니다. 여기서 누르면 센터에 신호가 서고,
//   센터가 업체를 부릅니다. 치과가 적는 것은 **메모 하나**입니다 (사용자 결정).
// ★ 자주 쓰는 글은 눌러서 넣습니다 — 매번 같은 말을 치지 않게.
// ★ 아날로그 주문과 리페어는 주문을 넣을 때 수거가 저절로 섭니다. 이 단추는 그 밖의 경우
//   (모델만 보낼 때, 모아서 보낼 때)에 씁니다.
// =========================================================

'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { submitPickupCancel, submitPickupRequest } from '@/server/actions/pickup';
import {
  PICKUP_MEMO_MAX,
  PICKUP_NOTICE,
  PICKUP_PHRASES,
  PICKUP_PLACE_DEFAULT,
  PICKUP_PLACES,
  type PickupPlace,
} from '@/server/domain/pickup';

export default function PickupRequestButton({ demo = false, visit }: { demo?: boolean; visit?: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState('');
  const [place, setPlace] = useState<PickupPlace>(PICKUP_PLACE_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    if (demo) return setOpen(false);
    setBusy(true);
    setError('');
    const result = await submitPickupRequest(place, memo);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setOpen(false);
    setMemo('');
    setPlace(PICKUP_PLACE_DEFAULT);
    startTransition(() => router.refresh());
  }

  function addPhrase(phrase: string) {
    setMemo((m) => (m.includes(phrase) ? m : (m ? `${m} ${phrase}` : phrase)).slice(0, PICKUP_MEMO_MAX));
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
        className="rounded-md bg-[#1279E8] px-3 py-1.5 text-[12.5px] font-bold text-white hover:bg-[#0F6BD0]"
      >
        수거 요청
      </button>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="수거 요청">
          <div className="w-full max-w-[440px] rounded-2xl bg-white p-6">
            <h3 className="text-[17px] font-extrabold tracking-[-0.02em] text-[#101828]">수거 요청</h3>
            <p className="mt-1.5 text-[13.5px] leading-[1.6] text-[#667085]">
              {/* 한 줄에 한 가지씩 — 사용자 "문단 끊어서" (2026-12-09) */}
              배송 기사님이 치과로 방문하여 수거합니다.
              <br />
              {PICKUP_PLACES.find((p) => p.key === place)?.guide}
            </p>
            {/* ★ 언제 오는지 — 리페어 창과 같은 글입니다 */}
            {visit ? (
              <div className="mt-3 flex items-center gap-3 rounded-xl bg-[#EFF6FF] px-4 py-3">
                <span className="text-[12px] font-bold text-[#5B7FC7]">방문 예정</span>
                <b className="text-[16px] font-extrabold tracking-[-0.02em] text-[#1554C8] tabular-nums">{visit}</b>
                <span className="ml-auto text-[11.5px] text-[#7C93BF]">일요일·공휴일 제외</span>
              </div>
            ) : (
              <p className="mt-2.5 rounded-lg bg-[#EFF6FF] px-3 py-2 text-[13px] font-semibold text-[#1554C8]">{PICKUP_NOTICE}</p>
            )}

            {/* ★ 어디서 가져가는가 — 기사는 대개 문 열기 전에 옵니다. 그래서 보관함이 기본입니다 */}
            <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="수거 장소">
              {PICKUP_PLACES.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="radio"
                  aria-checked={place === p.key}
                  onClick={() => setPlace(p.key)}
                  className={
                    'h-11 rounded-xl border text-[13.5px] transition-colors ' +
                    (place === p.key
                      ? 'border-[#1279E8] bg-[#EFF6FF] font-bold text-[#1554C8]'
                      : 'border-[#D0D5DD] text-[#475467] hover:border-[#98A2B3]')
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {PICKUP_PHRASES.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  onClick={() => addPhrase(phrase)}
                  className="rounded-full border border-[#D0D5DD] px-3 py-1 text-[12.5px] text-[#344054] hover:border-[#1279E8] hover:text-[#1279E8]"
                >
                  {phrase}
                </button>
              ))}
            </div>

            <textarea
              value={memo}
              onChange={(e) => setMemo(e.target.value.slice(0, PICKUP_MEMO_MAX))}
              rows={3}
              placeholder="기사님께 전할 말 (선택)"
              className="mt-3 w-full resize-none rounded-lg border border-[#D0D5DD] px-3 py-2.5 text-[14px] outline-none focus:border-[#1279E8]"
            />
            <p className="mt-1 text-right text-[11.5px] text-[#98A2B3] tabular-nums">
              {memo.length} / {PICKUP_MEMO_MAX}
            </p>

            {error && <p className="mt-2 rounded-lg bg-[#FEF3F2] px-3 py-2 text-[13px] text-[#B42318]">{error}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-10 rounded-lg px-4 text-[14px] font-semibold text-[#667085] hover:text-[#101828]"
              >
                닫기
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={send}
                className="h-10 rounded-lg bg-[#1279E8] px-5 text-[14px] font-bold text-white hover:bg-[#0F6BD0] disabled:opacity-50"
              >
                {busy ? '요청하는 중…' : '수거 요청'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** 치과가 방금 낸 요청을 거두는 작은 단추 — 수거대기일 때만 붙습니다 */
export function PickupCancelButton({ pickupId }: { pickupId: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function cancel() {
    setBusy(true);
    const result = await submitPickupCancel(pickupId);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    startTransition(() => router.refresh());
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={cancel}
      title={error || '수거 요청을 취소합니다'}
      className={'ml-1.5 text-[12px] font-semibold underline-offset-2 hover:underline disabled:opacity-50 ' + (error ? 'text-[#B42318]' : 'text-[#98A2B3]')}
    >
      {error ? '취소 안 됨' : '취소'}
    </button>
  );
}
