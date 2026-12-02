'use client';

// =========================================================
// 놓을 위치: src/components/flowtemp/FlowTempTabs.tsx
//
// FlowTemp 메뉴 안의 두 화면 (사용자 결정 2026-12-02 — "기기상태 탭이랑 성질이 비슷하네, 합치자").
//
//   진행 상황   /design/flowtemp   주문이 어디까지 갔는지
//   기기        /design/devices    치과 PC·서버 PC·디자인 PC 가 잘 도는지
//
// ★ 왼쪽 메뉴는 한 줄입니다. 멈춘 건을 보고 그 PC 가 왜 그런지 보러 가는 길이 이어져 있어
//   메뉴 둘로 갈라 둘 까닭이 없었습니다. 수가표 탭(PriceSheetTabs)과 같은 방식입니다.
// ★ **주소는 그대로**입니다. 이미 나간 알림(기기 꺼짐·설계 창 꺼짐)이 /design/devices 를 가리킵니다.
// =========================================================

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/design/flowtemp', label: '진행 상황' },
  { href: '/design/devices', label: '기기' },
];

export default function FlowTempTabs() {
  const path = usePathname();

  return (
    <nav className="mb-4 flex gap-1.5" aria-label="FlowTemp">
      {TABS.map((tab) => {
        const on = path === tab.href;

        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={on ? 'page' : undefined}
            className={
              'h-9 rounded-md px-3.5 text-[13.5px] font-semibold leading-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8] ' +
              (on ? 'bg-[#EEF1F5] text-[#1A2130]' : 'text-[#7C8595] hover:bg-[#F4F6F9] hover:text-[#4A5567]')
            }
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
