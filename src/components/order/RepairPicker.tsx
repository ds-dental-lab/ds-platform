// =========================================================
// 놓을 위치: src/components/order/RepairPicker.tsx
//
// 리페어할 주문 고르기. (2026-12-09)
//
// ★ 리페어 단추는 주문상세 안에 있어서, 주문을 먼저 찾아 열어야만 보였습니다
//   (사용자: "찾기 어렵긴 해 · 주문상세에서도, 첫 화면에서도 할 수 있게").
//   여기서 환자를 고르면 그 주문이 **리페어 창이 열린 채로** 뜹니다 (?repair=1).
// ★ 두 곳에서 씁니다 — 치과 HOME 의 「리페어 신청」 단추, 수거 요청 창의 리페어 갈래.
// ★ 고를 수 있는 것은 배송 중이거나 완료된 주문입니다. 최근 것부터, 이름으로 찾습니다.
// =========================================================

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { searchRepairableOrders } from '@/server/actions/repair';
import type { RepairableOrder } from '@/server/repositories/repair';
import { REMAKE_HELP, REPAIR_HELP } from '@/server/domain/order-status';

const STATUS: Record<string, string> = { shipping: '배송', completed: '완료' };

/**
 * 수정과 재제작을 나란히 — 모르는 사람이 헷갈리는 것은 이 둘의 차이입니다.
 * ★ 재제작은 여기서 못 넣습니다. 주문을 열면 단추가 따로 있다고만 알려 줍니다.
 */
export function RepairGuide() {
  return (
    <dl className="mb-3.5 space-y-2 rounded-xl bg-[#F8FAFC] px-4 py-3 text-[12.5px] leading-[1.55]">
      <div className="flex gap-3">
        <dt className="w-[52px] shrink-0 font-bold text-[#B25E09]">수정</dt>
        <dd className="min-w-0 flex-1 text-[#344054]">
          {REPAIR_HELP.line}
          <span className="block">{REPAIR_HELP.examples}</span>
        </dd>
      </div>
      <div className="flex gap-3">
        <dt className="w-[52px] shrink-0 font-bold text-[#667085]">재제작</dt>
        <dd className="min-w-0 flex-1 text-[#667085]">
          {REMAKE_HELP.line} {REMAKE_HELP.examples}.
          <span className="block text-[#98A2B3]">주문을 열면 리메이크 요청이 따로 있습니다.</span>
        </dd>
      </div>
    </dl>
  );
}

/** 창 안에 넣는 목록 — 찾는 칸과 줄들 */
export function RepairPickerList({
  onPicked,
  demoRows,
}: {
  onPicked?: () => void;
  /** 놀이터용 — 주면 서버를 안 부릅니다 */
  demoRows?: RepairableOrder[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<RepairableOrder[] | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    if (demoRows) return;

    // ★ 늦게 온 답이 새 답을 덮지 않게 — 마지막으로 보낸 것만 받습니다
    const mine = (turn.current += 1);
    const timer = setTimeout(
      async () => {
        const result = await searchRepairableOrders(query);
        if (turn.current === mine) setFound(result);
      },
      query ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [query, demoRows]);

  // 놀이터에서는 받은 줄을 그 자리에서 거릅니다
  const rows = demoRows ? demoRows.filter((r) => r.patientLabel.includes(query.trim())) : found;

  function pick(id: string) {
    onPicked?.();
    if (!demoRows) router.push(`/clinic/orders/${id}?repair=1`);
  }

  return (
    <div>
      <RepairGuide />
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="환자 이름으로 찾기"
        autoFocus
        className="h-11 w-full rounded-xl border border-[#D0D5DD] px-3.5 text-[14px] outline-none focus:border-[#1279E8]"
      />

      <div className="mt-2.5 max-h-[300px] overflow-y-auto rounded-xl border border-[#EEF0F3]">
        {rows === null ? (
          <p className="px-4 py-8 text-center text-[13px] text-[#98A2B3]">불러오는 중…</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] leading-[1.6] text-[#98A2B3]">
            {query.trim() ? '찾는 주문이 없습니다.' : '배송되었거나 완료된 주문이 없습니다.'}
          </p>
        ) : (
          <ul className="divide-y divide-[#F0F2F5]">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => pick(row.id)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#F5F9FF]"
                >
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] font-bold text-[#101828]">{row.patientLabel}</b>
                    <span className="mt-0.5 block truncate text-[12px] text-[#98A2B3] tabular-nums">
                      {row.teeth.length > 0 ? `${row.teeth.join(', ')}번 · ` : ''}
                      {row.day.slice(5).replace('-', '.')} {STATUS[row.status] ?? ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12.5px] font-bold text-[#1279E8]">리페어 ›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 치과 HOME 의 「리페어 신청」 단추 — 누르면 고르는 창이 뜹니다 */
export default function RepairStartButton({ demoRows }: { demoRows?: RepairableOrder[] }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`${REPAIR_HELP.title} — ${REPAIR_HELP.line} ${REPAIR_HELP.examples}`}
        className="rounded-md border border-[#F3D9B0] bg-[#FFFAF2] px-3 py-1.5 text-[12.5px] font-bold text-[#B25E09] hover:border-[#E09A1B]"
      >
        리페어 신청
      </button>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={REPAIR_HELP.title}>
          <div className="w-full max-w-[440px] rounded-2xl bg-white p-6">
            <h3 className="text-[17px] font-extrabold tracking-[-0.02em] text-[#101828]">{REPAIR_HELP.title}</h3>
            <p className="mb-4 mt-1.5 text-[13.5px] leading-[1.6] text-[#667085]">
              고칠 보철물의 주문을 골라 주세요.
              <br />
              수거도 함께 접수됩니다.
            </p>

            <RepairPickerList onPicked={() => setOpen(false)} demoRows={demoRows} />

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-10 rounded-lg px-4 text-[14px] font-semibold text-[#667085] hover:text-[#101828]"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
