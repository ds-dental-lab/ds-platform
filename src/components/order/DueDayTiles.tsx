// =========================================================
// 놓을 위치: src/components/order/DueDayTiles.tsx
//
// 요청시한을 **칸으로 늘어놓아** 고릅니다 — 리페어·재제작 창이 같이 씁니다 (2026-12-09).
//
// ★ 달력을 펼치지 않습니다. 창 안에서 아래로 펼쳐지는 달력은 창 높이에 잘렸습니다
//   (사용자: "사용하기 너무 불편한데? 잘리고").
// ★ 고를 수 없는 날은 칸 자체가 없습니다. 규칙은 checkDueDate 하나입니다 —
//   저장할 때 서버가 같은 함수로 다시 봅니다.
// ★ 주문 등록 화면은 예전 달력(DueDatePicker)을 그대로 씁니다. 거기는 창이 아니라 잘리지 않습니다.
// =========================================================

'use client';

import { useState } from 'react';
import { checkDueDate, formatDueLabel, type DueDatePolicy } from '@/server/domain/due-date';
import type { HolidayMap } from '@/server/domain/holiday';
import { addDays, getWeekday, WEEKDAY_LABEL, type IsoDate } from '@/server/domain/week';

export default function DueDayTiles({
  value,
  today,
  policy = 'standard',
  holidays = {},
  onChange,
  label = '언제까지 필요하세요?',
}: {
  value: IsoDate;
  today: IsoDate;
  policy?: DueDatePolicy;
  holidays?: HolidayMap;
  onChange: (date: IsoDate) => void;
  label?: string;
}) {
  /** 몇 주치를 보여 주는가 */
  const [weeks, setWeeks] = useState(1);

  const days: IsoDate[] = [];
  for (let i = 0, day = today; days.length < weeks * 7 && i < 150; i += 1, day = addDays(day, 1)) {
    if (checkDueDate(day, today, policy, holidays).selectable) days.push(day);
  }
  // 기본값이 첫 줄 밖이어도 고른 날은 늘 보입니다
  if (!days.includes(value)) days.push(value);

  const note = checkDueDate(value, today, policy, holidays).note;

  return (
    <div>
      <p className="mb-2.5 flex items-baseline justify-between">
        <span className="text-[13.5px] font-bold text-[#101828]">{label}</span>
        <span className="text-[12px] tabular-nums text-[#98A2B3]">{formatDueLabel(value)}</span>
      </p>

      <div className="grid grid-cols-7 gap-1.5">
        {days.map((day) => {
          const on = day === value;

          return (
            <button
              key={day}
              type="button"
              aria-pressed={on}
              aria-label={formatDueLabel(day)}
              onClick={() => onChange(day)}
              className={
                'flex h-[54px] flex-col items-center justify-center rounded-xl transition-colors ' +
                (on ? 'bg-[#1279E8] text-white' : 'bg-[#F2F4F7] text-[#101828] hover:bg-[#E7EAEF]')
              }
            >
              <span className={'text-[11px] ' + (on ? 'text-white/80' : getWeekday(day) === 6 ? 'text-[#1279E8]' : 'text-[#98A2B3]')}>
                {WEEKDAY_LABEL[getWeekday(day)]}
              </span>
              <b className="text-[15px] font-extrabold leading-tight tabular-nums">{Number(day.slice(8, 10))}</b>
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-3">
        <button
          type="button"
          onClick={() => setWeeks((w) => w + 1)}
          className="text-[12.5px] font-semibold text-[#667085] hover:text-[#101828]"
        >
          더 뒤의 날짜 보기
        </button>
        {note && <span className="text-[12px] text-[#B54708]">{note}</span>}
      </div>
    </div>
  );
}
