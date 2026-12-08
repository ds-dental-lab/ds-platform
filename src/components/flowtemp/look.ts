// =========================================================
// 놓을 위치: src/components/flowtemp/look.ts
//
// FlowTemp 화면의 색과 때 적는 법 — PC 화면(/design/flowtemp)과 폰 화면(/m/flowtemp)이 같이 씁니다.
// ★ 두 군데에 따로 적어 두면 한쪽만 고쳐집니다 (2026-12-08 폰 화면을 만들며 꺼냄).
// =========================================================

import type { BoardTone } from '@/server/domain/auto-print';
import { CREDITS_LOW, type DeviceState } from '@/server/domain/device-health';
import type { CreditsTone, FlowHand } from '@/server/domain/flowtemp-board';

export const CHIP: Record<BoardTone, { bg: string; ink: string }> = {
  error: { bg: '#FDECEA', ink: '#A32F2F' },
  action: { bg: '#FFF6E5', ink: '#8A5A12' },
  delay: { bg: '#FFF6E5', ink: '#8A5A12' },
  progress: { bg: '#EAF2FE', ink: '#1257B8' },
  done: { bg: '#E7F5EE', ink: '#0E6B49' },
  info: { bg: '#F2F4F7', ink: '#5B6577' },
};

export const HAND: Record<FlowHand, { bg: string; ink: string; label: string }> = {
  치과: { bg: '#FFF6E5', ink: '#8A5A12', label: '치과가 할 일' },
  센터: { bg: '#FDECEA', ink: '#A32F2F', label: '센터가 할 일' },
  기계: { bg: '#F2F4F7', ink: '#5B6577', label: '스스로 다시 합니다' },
};

export const CREDIT: Record<CreditsTone, { ink: string; note: string }> = {
  unknown: { ink: '#5B6577', note: '다음 내보내기 뒤에 숫자가 나옵니다' },
  ok: { ink: '#1A2130', note: `${CREDITS_LOW}건 이하가 되면 알림이 옵니다` },
  low: { ink: '#A32F2F', note: '곧 떨어집니다 — 요금제에서 채워 주세요' },
  empty: { ink: '#A32F2F', note: '다 떨어졌습니다 — 다음 주문부터 멈춥니다' },
};

export const DOT: Record<DeviceState, string> = {
  offline: '#D64545',
  warn: '#E09A1B',
  ok: '#12855B',
  resting: '#B6BECC',
  legacy: '#B6BECC',
};

export function clock(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function ago(iso: string | null, now: number): string {
  if (!iso) return '소식 없음';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
