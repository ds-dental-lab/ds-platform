// =========================================================
// 놓을 위치: src/components/home/DeliveryCard.tsx
//
// HOME 가운데 칸 — 배송 예정. **오늘**과 **내일**을 탭으로 봅니다 (2026-12-09).
//
// ★ 전에는 오늘 것만 있었습니다. 내일 나갈 것을 오늘 미리 봐야 디자인·제작 순서를
//   잡습니다 — 다른 기공소 장부의 '내일 납품건' 을 보고 사용자가 넣자고 한 것.
// ★ **칸을 늘리지 않고 탭으로** 넣습니다. HOME 은 세 칸이 같은 줄에서 끝나야 해서
//   (domain/worklist 의 homeLeftLayout), 카드를 하나 더 세우면 그 규칙이 깨집니다.
// ★ '내일' 은 일요일을 건너뜁니다 — 토요일에는 탭 이름이 '월요일' 로 바뀝니다
//   (domain/due-date 의 nextShipDay). 이름은 서버가 정해 내려 줍니다.
// ★ 처음엔 오늘 탭. 오늘 것이 하나도 없고 내일 것만 있어도 오늘을 엽니다 —
//   열 때마다 탭이 달라지면 "지금 보는 게 어느 날이지" 를 매번 확인해야 합니다.
// =========================================================

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { STATUS_LABEL } from '@/server/domain/order-status';
import type { HomeDelivery } from '@/server/repositories/home';

export default function DeliveryCard({
  today,
  next,
  nextLabel,
  ordersPath,
  deliveriesPath,
}: {
  today: HomeDelivery[];
  next: HomeDelivery[];
  nextLabel: string;
  ordersPath: string;
  deliveriesPath: string;
}) {
  const [tab, setTab] = useState<'today' | 'next'>('today');
  const rows = tab === 'today' ? today : next;
  const dayWord = tab === 'today' ? '오늘' : nextLabel;

  return (
    <>
      <div className="flex items-center">
        <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">배송 예정</h2>
        <Link href={deliveriesPath} className="ml-auto text-[13.5px] text-[#4A5567] hover:text-[#1279E8]">
          배송 일정확인하러 가기 ›
        </Link>
      </div>

      <div role="tablist" aria-label="배송 예정 날짜" className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-[#F2F4F7] p-1">
        <Tab on={tab === 'today'} onClick={() => setTab('today')} label="오늘" count={today.length} />
        <Tab on={tab === 'next'} onClick={() => setTab('next')} label={nextLabel} count={next.length} />
      </div>

      {rows.length === 0 ? (
        <div className="grid flex-1 place-items-center text-center text-[14px] text-[#98A2B3]">
          {dayWord} 배송 예정인 케이스가 없습니다.
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-[#F0F2F5]">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                href={`${ordersPath}/${row.id}`}
                className="flex items-center gap-3 py-2.5 text-[14px] hover:bg-[#F8F9FB]"
              >
                <span className="text-[#98A2B3]">{row.clinicName}</span>
                <b className="font-semibold text-[#1A2130]">{row.patientLabel}</b>
                <span className="ml-auto text-[13px] text-[#4A5567]">{STATUS_LABEL[row.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Tab({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={
        'h-8 rounded-md text-[13.5px] font-semibold transition-colors ' +
        (on ? 'bg-white text-[#1A2130] shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-[#667085] hover:text-[#1A2130]')
      }
    >
      {label} <span className={'tabular-nums ' + (on ? 'text-[#1279E8]' : 'text-[#98A2B3]')}>{count}</span>
    </button>
  );
}
