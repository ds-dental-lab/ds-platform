// =========================================================
// 놓을 위치: src/components/order/RepairRequest.tsx
//
// 리페어 신청. (설계서 §4.5, Q-13, Q-15)
//   배송·완료 상태에서만 나타납니다 — 리메이크와 같은 시점입니다.
//
// 고칠 보철물을 고르고 무엇이 문제인지 적습니다.
// 신청하면 기공소가 보철물을 수거해 가므로, 수거 시점을 미리 알려 줍니다.
// =========================================================

'use client';

import { PICKUP_NOTICE } from '@/server/domain/pickup';
import { useState, useTransition } from 'react';
import { REPAIR_HELP } from '@/server/domain/order-status';
import { useRouter } from 'next/navigation';
import { submitRepair } from '@/server/actions/repair';
import { buildAbbr, type ProsthesisCatalog } from '@/server/domain/prosthesis';
import {
  canRequestRemakeAsAny,
  checkRepairReasons,
  buildRepairNote,
  REPAIR_REASONS,
  type OrderStatus,
  type Sector,
} from '@/server/domain/order-status';
import DueDayTiles from '@/components/order/DueDayTiles';
import type { HolidayMap } from '@/server/domain/holiday';
import type { IsoDate } from '@/server/domain/week';
import type { OrderDetailItem } from '@/server/repositories/order';

/**
 * ★ 배송 업체는 센터가 부릅니다 (2026-12-09). 다음날 오전 방문은 사용자가 확인한 기준입니다.
 *   치과에게는 "언제 가지러 오는가"를 미리 알려 주어야 합니다.
 */
// 글은 domain/pickup 에 있습니다 — 수거 요청 창과 같은 글을 씁니다 (2026-12-09)

export interface RepairRequestProps {
  orderId: string;
  status: OrderStatus;
  items: OrderDetailItem[];
  prosthesisCatalog: ProsthesisCatalog;
  /** 이 주문에서 내가 맡은 자리들. 치과와 디자인센터가 넣습니다 */
  roles: Sector[];
  /** 오늘 (서버 시각). 요청시한 달력의 기준입니다 */
  today: IsoDate;
  /** 기본 요청시한 */
  defaultDue: IsoDate;
  /** 쉬는 날. 요청시한 달력이 이걸로 막습니다 */
  holidays?: HolidayMap;
  /** 만든 뒤 어디로 갈지 */
  basePath?: string;
  /** 창을 연 채로 시작합니다 — 첫 화면에서 주문을 골라 들어왔을 때 (?repair=1) */
  autoOpen?: boolean;
}

export default function RepairRequest({
  orderId,
  status,
  items,
  prosthesisCatalog,
  roles,
  today,
  defaultDue,
  holidays = {},
  basePath = '/clinic/orders',
  autoOpen = false,
}: RepairRequestProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);

  const [open, setOpen] = useState(autoOpen);
  // ★ 하나뿐이면 미리 골라 둡니다
  const [selected, setSelected] = useState<string[]>(items.length === 1 ? [items[0].id] : []);
  /** 고른 증상들. 대부분 이 다섯 가지로 끝납니다 */
  const [reasons, setReasons] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState<IsoDate>(defaultDue);
  const [error, setError] = useState('');

  if (!canRequestRemakeAsAny(status, roles)) return null;

  const busy = saving || pending;

  function toggle(itemId: string) {
    setSelected((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  }

  async function handleSubmit() {
    setError('');

    // 무엇이 문제인지 없이 보내면 기공소가 물어보러 전화합니다
    const verdict = checkRepairReasons(reasons, notes);
    if (!verdict.ok) {
      setError(verdict.reason);
      return;
    }

    setSaving(true);

    const result = await submitRepair({
      orderId,
      itemIds: selected,
      // ★ 코드가 아니라 사람 말로 보냅니다. 기공작업지시서에 그대로 실립니다
      notes: buildRepairNote(reasons, notes),
      dueDate,
    });

    setSaving(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setOpen(false);
    setSelected([]);
    setReasons([]);
    setNotes('');
    startTransition(() => router.push(`${basePath}/${result.orderId}`));
  }

  function toggleReason(code: string) {
    setError('');
    setReasons((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  }

  return (
    <>
      {/* 시안 .dt-bar 의 버튼들과 같은 모양으로 섭니다 */}
      <button
        type="button"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
        title={`${REPAIR_HELP.title} — ${REPAIR_HELP.line} ${REPAIR_HELP.examples}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-[#F3D9B0] bg-[#FFFAF2] px-4 py-2.5 text-[13.5px] font-bold text-[#B25E09] hover:border-[#E09A1B]"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12.4 2.8a4 4 0 0 0-5 5.4L2.8 12.8a1.3 1.3 0 0 0 1.8 1.8l4.6-4.6a4 4 0 0 0 5.4-5l-1.9 1.9-2.2-2.2z" />
        </svg>
        리페어 요청
      </button>

      {open && (
        /*
          ★ 모양을 다시 짰습니다 (사용자 2026-12-09 — "사용하기 너무 불편한데? 잘리고, 세련돼 보이지도 않고").
            · 달력이 창 안에서 아래로 펼쳐지며 잘렸습니다 → **날짜를 칸으로 늘어놓아** 누르면 끝나게.
            · 창 전체가 스크롤되어 단추가 화면 밖에 있었습니다 → 머리와 꼬리는 붙박이, 가운데만 움직임.
            · 보철물이 하나뿐이면 미리 골라 둡니다 — 고를 것이 없는데 누르게 하지 않습니다.
        */
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={REPAIR_HELP.title}>
          <div className="flex max-h-[min(720px,92vh)] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl bg-white">
            {/* ---------- 머리 ---------- */}
            <div className="flex items-center px-6 pb-1 pt-5">
              <h3 className="flex-1 text-[18px] font-extrabold tracking-[-0.03em] text-[#101828]">{REPAIR_HELP.title}</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={busy}
                aria-label="닫기"
                className="-mr-2 grid h-8 w-8 place-items-center rounded-full text-[#98A2B3] hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M2 2l10 10M12 2 2 12" />
                </svg>
              </button>
            </div>

            {/* ---------- 몸 — 여기만 움직입니다 ---------- */}
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-5 pt-4">
              <section>
                <Label>고칠 보철물</Label>
                {items.length === 0 ? (
                  <p className="rounded-xl bg-[#F2F4F7] px-3 py-4 text-center text-[13.5px] text-[#98A2B3]">보철물이 없습니다.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {items.map((item) => {
                      const checked = selected.includes(item.id);

                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={checked}
                          onClick={() => toggle(item.id)}
                          className={
                            'flex h-[52px] items-center gap-2.5 rounded-xl px-3.5 text-left transition-colors ' +
                            (checked ? 'bg-[#1279E8] text-white' : 'bg-[#F2F4F7] text-[#101828] hover:bg-[#E7EAEF]')
                          }
                        >
                          <b className="text-[17px] font-extrabold tabular-nums tracking-[-0.02em]">
                            {item.is_pontic ? 'X' : item.tooth_number}
                          </b>
                          <span className={'text-[12.5px] ' + (checked ? 'text-white/80' : 'text-[#667085]')}>
                            {buildAbbr(prosthesisCatalog, item.type_code, item.material_code)}
                            {item.slot === 2 && ' · 중복 2'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/*
                ★ 다섯 가지가 거의 전부입니다 (사용자 경험).
                  자유 입력만 두면 같은 문제를 사람마다 다르게 적습니다 —
                  '컨택 타이트' · '인접면 조정' · '옆 이랑 껴요' 가 다 같은 말입니다.
                  버튼으로 두면 기공소가 바로 알아보고 나중에 세어 볼 수도 있습니다.
              */}
              <section>
                <Label hint="여러 개 가능">증상</Label>
                <div className="flex flex-wrap gap-2">
                  {REPAIR_REASONS.map((reason) => {
                    const on = reasons.includes(reason.code);

                    return (
                      <button
                        key={reason.code}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleReason(reason.code)}
                        className={
                          'h-10 rounded-full px-4 text-[13.5px] font-semibold transition-colors ' +
                          (on ? 'bg-[#1279E8] text-white' : 'bg-[#F2F4F7] text-[#344054] hover:bg-[#E7EAEF]')
                        }
                      >
                        {reason.label}
                      </button>
                    );
                  })}
                </div>

                {/* '기타' 를 골랐을 때만 손으로 적습니다 */}
                {reasons.includes('etc') && (
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    autoFocus
                    placeholder="무엇이 문제인지 적어 주세요"
                    className="mt-2.5 w-full resize-none rounded-xl bg-[#F2F4F7] px-3.5 py-2.5 text-[14px] outline-none placeholder:text-[#98A2B3] focus:bg-white focus:shadow-[inset_0_0_0_1.5px_#1279E8]"
                  />
                )}
              </section>

              {/*
                ★ 리페어에도 시한이 필요합니다. 리페어는 대개 급합니다 — 환자가 다시 오는 날이 정해져 있습니다.
                ★ 달력을 펼치지 않습니다. 가까운 날을 칸으로 늘어놓고, 모자라면 더 불러옵니다.
              */}
              <section>
                {/* ★ 서버(services/repair)가 3번째 영업일 전을 막습니다 — 일반 주문보다 하루 빠름 (policy 'repair'). 화면이 오늘부터 고르게 해서
                    누르면 "최소 납기는 …" 로 튕겼습니다 (2026-12-09 실제 계정에서 찾음) — 같은 기준으로. */}
                <DueDayTiles value={dueDate} today={today} policy="repair" holidays={holidays} onChange={setDueDate} />
              </section>
            </div>

            {/* ---------- 꼬리 — 늘 보입니다 ---------- */}
            <div className="border-t border-[#F0F2F5] px-6 pb-5 pt-3.5">
              {error && <p className="mb-2.5 rounded-lg bg-[#FEF3F2] px-3 py-2 text-[13px] text-[#B42318]">{error}</p>}

              {/* 언제 가지러 오는지 — 수거 요청 창과 같은 글입니다 */}
              <p className="mb-2.5 text-center text-[12px] text-[#98A2B3]">{PICKUP_NOTICE}</p>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={busy || selected.length === 0 || reasons.length === 0}
                className="h-12 w-full rounded-xl bg-[#1279E8] text-[15px] font-bold text-white hover:bg-[#0F6BD0] disabled:bg-[#E4E7EC] disabled:text-[#98A2B3]"
              >
                {busy
                  ? '접수하는 중…'
                  : selected.length === 0
                    ? '고칠 보철물을 골라 주세요'
                    : reasons.length === 0
                      ? '증상을 골라 주세요'
                      : '수정 요청'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <p className="mb-2.5 flex items-baseline justify-between">
      <span className="text-[13.5px] font-bold text-[#101828]">{children}</span>
      {hint && <span className="text-[12px] text-[#98A2B3] tabular-nums">{hint}</span>}
    </p>
  );
}

