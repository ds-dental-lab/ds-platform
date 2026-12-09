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
import { RepairPickerList } from '@/components/order/RepairPicker';
import type { RepairableOrder } from '@/server/repositories/repair';
import {
  PICKUP_MEMO_MAX,
  PICKUP_NOTICE,
  PICKUP_PHRASES,
  PICKUP_PLACE_DEFAULT,
  PICKUP_PLACES,
  PICKUP_REASONS,
  type PickupReason,
  type PickupPlace,
} from '@/server/domain/pickup';

export default function PickupRequestButton({
  demo = false,
  visit,
  demoRepairRows,
}: {
  demo?: boolean;
  visit?: string;
  /** 놀이터용 — 리페어 갈래의 주문 목록 */
  demoRepairRows?: RepairableOrder[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState('');
  const [place, setPlace] = useState<PickupPlace>(PICKUP_PLACE_DEFAULT);
  /** 무엇을 보내는가 — 고르기 전에는 아무것도 안 엽니다 */
  const [what, setWhat] = useState<PickupReason | null>(null);
  /** 수정 갈래 안에서 재제작으로 넘어갔는가 — 목록은 같고 여는 창만 다릅니다 */
  const [remake, setRemake] = useState(false);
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
          setWhat(null);
          setRemake(false);
          setOpen(true);
        }}
        className="rounded-md bg-[#1279E8] px-3 py-1.5 text-[12.5px] font-bold text-white hover:bg-[#0F6BD0]"
      >
        수거 요청
      </button>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="수거 요청">
          <div className="w-full max-w-[460px] rounded-2xl bg-white p-6">
            {/* ---------- 머리 — 제목 하나, 되돌아가기와 닫기 ---------- */}
            <div className="flex items-center gap-1">
              {what !== null && (
                <button
                  type="button"
                  onClick={() => (remake ? setRemake(false) : setWhat(null))}
                  aria-label="앞으로"
                  className="-ml-2 grid h-8 w-8 place-items-center rounded-full text-[20px] leading-none text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
                >
                  ‹
                </button>
              )}
              <h3 className="flex-1 text-[18px] font-extrabold tracking-[-0.03em] text-[#101828]">
                {what === 'repair' && remake ? '재제작' : (PICKUP_REASONS.find((r) => r.key === what)?.label ?? '수거 요청')}
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="닫기"
                className="-mr-2 grid h-8 w-8 place-items-center rounded-full text-[#98A2B3] hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M2 2l10 10M12 2 2 12" />
                </svg>
              </button>
            </div>

            {/* ---------- 먼저 묻습니다 — 둘 중 하나 ----------
                ★ 단추를 늘리지 않고 이 창 하나에서 가릅니다 (사용자 2026-12-09 — "버튼이 많아질수록
                  조잡해 보이는데 · 눌렀을 때 딱 두 가지 큰 화면").
                ★ 수거를 부르는 까닭은 대개 보철물 수정(리페어)입니다. 그건 주문에 붙여 넣어야
                  기록이 남고 수거가 둘이 되지 않습니다 — 고르면 주문 고르기로 넘어갑니다.
                ★ 꾸밈을 뺐습니다 (사용자: "세련되게 · AI 티가 너무 많이 나"). 아이콘 상자·그림자·
                  설명 세 줄을 걷고, 글자 크기와 채움 하나로만 가릅니다. 자주 쓰는 쪽이 채운 쪽입니다. */}
            {what === null && (
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                {PICKUP_REASONS.map((r) => {
                  const main = r.key === 'repair';
                  return (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => {
                        setError('');
                        setWhat(r.key);
                      }}
                      className={
                        'flex h-[136px] flex-col rounded-[14px] px-[18px] pb-4 pt-[18px] text-left transition-colors ' +
                        (main ? 'bg-[#1279E8] text-white hover:bg-[#0F6BD0]' : 'bg-[#F2F4F7] text-[#101828] hover:bg-[#E7EAEF]')
                      }
                    >
                      <b className="block text-[17px] font-extrabold tracking-[-0.03em]">{r.label}</b>
                      <span className={'mt-1 block text-[13px] ' + (main ? 'text-white/80' : 'text-[#667085]')}>{r.sub}</span>
                      <svg
                        className={'ml-auto mt-auto ' + (main ? 'text-white' : 'text-[#98A2B3]')}
                        width="20"
                        height="20"
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M4 10h12M11 5l5 5-5 5" />
                      </svg>
                    </button>
                  );
                })}
              </div>
            )}

            {what === 'repair' && (
              <div className="mt-4">
                <RepairPickerList
                  key={remake ? 'remake' : 'repair'}
                  mode={remake ? 'remake' : 'repair'}
                  onSwitch={() => setRemake((v) => !v)}
                  onPicked={() => setOpen(false)}
                  demoRows={demoRepairRows}
                />
              </div>
            )}

            {what === 'etc' && (
              <>
            <p className="mt-3 text-[13.5px] leading-[1.6] text-[#667085]">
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
            <p className="mt-5 text-[12.5px] font-bold text-[#344054]">수거 장소</p>
            <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label="수거 장소">
              {PICKUP_PLACES.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="radio"
                  aria-checked={place === p.key}
                  onClick={() => setPlace(p.key)}
                  className={
                    'flex h-12 items-center gap-2 whitespace-nowrap rounded-xl border px-3 text-left text-[13px] tracking-[-0.02em] transition-colors ' +
                    (place === p.key
                      ? 'border-[#1279E8] bg-[#EFF6FF] font-bold text-[#1554C8] shadow-[inset_0_0_0_1px_#1279E8]'
                      : 'border-[#D0D5DD] text-[#475467] hover:border-[#98A2B3]')
                  }
                >
                  {/* 고르는 것임을 동그라미로 — 아래의 눌러 넣는 글과 다른 종류입니다 */}
                  <span
                    aria-hidden="true"
                    className={
                      'grid h-[16px] w-[16px] shrink-0 place-items-center rounded-full border-[1.5px] ' +
                      (place === p.key ? 'border-[#1279E8]' : 'border-[#C2C8D2]')
                    }
                  >
                    {place === p.key && <span className="h-[8px] w-[8px] rounded-full bg-[#1279E8]" />}
                  </span>
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-5 flex items-baseline justify-between border-t border-[#EEF0F3] pt-4">
              <p className="text-[12.5px] font-bold text-[#344054]">
                전할 말 <span className="font-normal text-[#98A2B3]">선택</span>
              </p>
              <p className="text-[11.5px] text-[#98A2B3]">눌러서 넣기</p>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PICKUP_PHRASES.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  onClick={() => addPhrase(phrase)}
                  className="rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[12px] text-[#475467] hover:bg-[#E4E7EC]"
                >
                  <span aria-hidden="true" className="mr-1 text-[#98A2B3]">+</span>
                  {phrase}
                </button>
              ))}
            </div>

            <textarea
              value={memo}
              onChange={(e) => setMemo(e.target.value.slice(0, PICKUP_MEMO_MAX))}
              rows={3}
              placeholder="기사님께 전할 말"
              className="mt-2.5 w-full resize-none rounded-lg border border-[#D0D5DD] px-3 py-2.5 text-[14px] outline-none focus:border-[#1279E8]"
            />
            <p className="mt-1 text-right text-[11.5px] text-[#98A2B3] tabular-nums">
              {memo.length} / {PICKUP_MEMO_MAX}
            </p>

            {error && <p className="mt-2 rounded-lg bg-[#FEF3F2] px-3 py-2 text-[13px] text-[#B42318]">{error}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={send}
                className="h-11 w-full rounded-xl bg-[#1279E8] text-[14.5px] font-bold text-white hover:bg-[#0F6BD0] disabled:opacity-50"
              >
                {busy ? '요청하는 중…' : '수거 요청'}
              </button>
            </div>
              </>
            )}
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
