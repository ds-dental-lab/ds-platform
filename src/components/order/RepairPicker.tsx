// =========================================================
// 놓을 위치: src/components/order/RepairPicker.tsx
//
// 리페어할 주문 고르기. (2026-12-09)
//
// ★ 리페어 단추는 주문상세 안에 있어서, 주문을 먼저 찾아 열어야만 보였습니다
//   (사용자: "찾기 어렵긴 해 · 주문상세에서도, 첫 화면에서도 할 수 있게").
//   여기서 환자를 고르면 그 주문이 **리페어 창이 열린 채로** 뜹니다 (?repair=1).
// ★ 수거 요청 창의 수정 갈래가 씁니다. 첫 화면에 단추를 따로 두었다가 걷었습니다 —
//   단추가 늘수록 조잡해 보여, 「수거 요청」 하나에서 증상으로 가릅니다 (사용자 2026-12-09).
// ★ 고를 수 있는 것은 배송 중이거나 완료된 주문입니다. 최근 것부터, 이름으로 찾습니다.
// =========================================================

'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { searchRepairableOrders } from '@/server/actions/repair';
import type { RepairableOrder } from '@/server/repositories/repair';

const STATUS: Record<string, string> = { shipping: '배송', completed: '완료' };

/** 창 안에 넣는 목록 — 찾는 칸과 줄들 */
export function RepairPickerList({
  onPicked,
  demoRows,
  mode = 'repair',
  onSwitch,
}: {
  onPicked?: () => void;
  /** 고른 주문에서 무엇을 여는가 — 수정(리페어) 창이냐 재제작 창이냐 */
  mode?: 'repair' | 'remake';
  /** 아래 글을 눌러 다른 쪽으로 — 주면 글이 눌립니다 */
  onSwitch?: () => void;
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
    if (!demoRows) router.push(`/clinic/orders/${id}?${mode}=1`);
  }

  return (
    <div>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="환자 이름"
        autoFocus
        className="h-11 w-full rounded-xl bg-[#F2F4F7] px-3.5 text-[14px] outline-none placeholder:text-[#98A2B3] focus:bg-white focus:shadow-[inset_0_0_0_1.5px_#1279E8]"
      />

      <div className="-mx-2 mt-2 max-h-[320px] overflow-y-auto">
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
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-[#F5F7FA]"
                >
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] font-bold text-[#101828]">{row.patientLabel}</b>
                    <span className="mt-0.5 block truncate text-[12px] text-[#98A2B3] tabular-nums">
                      {row.teeth.length > 0 ? `${row.teeth.join(', ')}번 · ` : ''}
                      {row.day.slice(5).replace('-', '.')} {STATUS[row.status] ?? ''}
                    </span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 text-[18px] leading-none text-[#C2C8D2]">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 수정과 재제작이 헷갈릴 때 — 상자 대신 한 줄.
          ★ 재제작 단추를 첫 화면에 따로 두지 않습니다 (사용자 2026-12-09 "1번으로 하자") —
            이 글을 누르면 같은 목록이 재제작할 주문 고르기로 바뀝니다. */}
      <p className="mt-3 border-t border-[#F0F2F5] pt-3 text-[12px] leading-[1.6] text-[#98A2B3]">
        {mode === 'repair' ? '주문을 고르면 수거까지 함께 접수됩니다.' : '주문을 고르면 재제작 창이 열립니다.'}
        {onSwitch && (
          <>
            <br />
            {mode === 'repair' ? '새로 만들어야 하나요? ' : '보내서 고치면 되나요? '}
            <button type="button" onClick={onSwitch} className="font-semibold text-[#1279E8] hover:underline">
              {mode === 'repair' ? '재제작 요청' : '보철물 수정'}
            </button>
          </>
        )}
      </p>
    </div>
  );
}
