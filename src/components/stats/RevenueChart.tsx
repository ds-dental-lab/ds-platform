// =========================================================
// 놓을 위치: src/components/stats/RevenueChart.tsx
//
// 전월 대비 매출 추이 — 선 두 줄 (지난달 주황 · 이번 달 파랑).
// 「일별 매출」 과 「누적 매출」 을 바꿔 봅니다. (사용자 시안 2026-12-10)
//
// ★ 차트 도구를 들이지 않습니다. 선 두 줄과 눈금이 전부라 SVG 로 그립니다.
// ★ 이번 달 선은 **오늘까지만** 긋습니다 (upTo). 아직 안 온 날을 0 으로 이으면
//   매출이 바닥으로 떨어진 것처럼 보입니다.
// =========================================================

'use client';

import { useState } from 'react';

export interface RevenueChartProps {
  now: number[];
  before: number[];
  nowLabel: string;
  beforeLabel: string;
  /** 이번 달 선을 며칠까지 그을까 */
  upTo: number;
}

const W = 640;
const H = 250;
const PAD = { left: 62, right: 14, top: 14, bottom: 28 };

const NOW = '#2F6FED';
const BEFORE = '#F0A020';

function cumulate(series: number[]): number[] {
  let sum = 0;
  return series.map((v) => (sum += v));
}

/** 눈금 꼭대기 — 1·2·5 로 떨어지는 값 */
function niceTop(max: number): number {
  if (max <= 0) return 100000;
  const step = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (max <= m * step) return m * step;
  return 10 * step;
}

export default function RevenueChart({ now, before, nowLabel, beforeLabel, upTo }: RevenueChartProps) {
  const [mode, setMode] = useState<'daily' | 'sum'>('daily');
  const [hover, setHover] = useState<number | null>(null);

  const a = (mode === 'sum' ? cumulate(now) : now).slice(0, upTo);
  const b = mode === 'sum' ? cumulate(before) : before;

  const days = Math.max(now.length, before.length);
  const top = niceTop(Math.max(0, ...a, ...b));

  const x = (i: number) => PAD.left + (i / Math.max(1, days - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);
  const path = (s: number[]) => s.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);

  return (
    <div>
      <div className="flex items-center gap-4 px-5 pt-4">
        <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">전월 대비 매출 추이</h2>

        <span className="flex items-center gap-1.5 text-[12.5px] text-[#4A5567]">
          <i className="inline-block h-[3px] w-4 rounded" style={{ background: BEFORE }} />
          {beforeLabel}
        </span>
        <span className="flex items-center gap-1.5 text-[12.5px] text-[#4A5567]">
          <i className="inline-block h-[3px] w-4 rounded" style={{ background: NOW }} />
          {nowLabel}
        </span>

        <div className="ml-auto flex overflow-hidden rounded-md border border-[#DDE2EA]">
          {(
            [
              ['sum', '누적 매출'],
              ['daily', '일별 매출'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={
                'h-8 px-3.5 text-[13px] font-semibold ' +
                (mode === value ? 'bg-[#1279E8] text-white' : 'bg-white text-[#4A5567] hover:bg-[#F4F6F9]')
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 block w-full"
        role="img"
        aria-label={`${beforeLabel}과 ${nowLabel}의 ${mode === 'sum' ? '누적' : '일별'} 매출`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (days - 1));
          setHover(i >= 0 && i < days ? i : null);
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="#EEF1F5" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize="10.5" fill="#98A2B3">
              {Math.round(t).toLocaleString('ko-KR')}
            </text>
          </g>
        ))}

        {Array.from({ length: days }, (_, i) => i)
          .filter((i) => i % 2 === 0)
          .map((i) => (
            <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10.5" fill="#98A2B3">
              {i + 1}일
            </text>
          ))}

        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="#DDE2EA" />}

        <path d={path(b)} fill="none" stroke={BEFORE} strokeWidth="2" strokeLinejoin="round" />
        {a.length > 0 && <path d={path(a)} fill="none" stroke={NOW} strokeWidth="2" strokeLinejoin="round" />}

        {b.map((v, i) => (
          <circle key={`b${i}`} cx={x(i)} cy={y(v)} r={hover === i ? 3.5 : 2} fill={BEFORE} />
        ))}
        {a.map((v, i) => (
          <circle key={`a${i}`} cx={x(i)} cy={y(v)} r={hover === i ? 3.5 : 2} fill={NOW} />
        ))}
      </svg>

      {/* 가리킨 날의 값 — 그림 위에 띄우지 않고 아래 한 줄로 */}
      <p className="h-9 px-5 pb-3 text-[12.5px] text-[#4A5567]">
        {hover !== null && (
          <>
            <b className="font-semibold text-[#1A2130]">{hover + 1}일</b>
            <span className="ml-3" style={{ color: BEFORE }}>
              {beforeLabel} {b[hover] !== undefined ? `${Math.round(b[hover]).toLocaleString('ko-KR')}원` : '—'}
            </span>
            <span className="ml-3" style={{ color: NOW }}>
              {nowLabel} {a[hover] !== undefined ? `${Math.round(a[hover]).toLocaleString('ko-KR')}원` : '—'}
            </span>
          </>
        )}
      </p>
    </div>
  );
}
