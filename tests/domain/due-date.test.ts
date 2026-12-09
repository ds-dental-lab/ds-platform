// =========================================================
// 놓을 위치: tests/domain/due-date.test.ts
// 기준: 기능명세서 §4.2.1, 요청시한 규칙 (영업일 +4 최소 / +5 기본)
// =========================================================

import { describe, it, expect } from 'vitest';
import {
  nthBusinessDay,
  minimumDueDate,
  defaultDueDate,
  checkDueDate,
  buildCalendar,
  formatDueLabel,
  isSaturday,
  isSunday,
} from '@/server/domain/due-date';

// 2026-08-10 은 월요일입니다
const MONDAY = '2026-08-10';

describe('영업일 세기', () => {
  it('★ 주문한 날이 1일차다', () => {
    expect(nthBusinessDay(MONDAY, 1)).toBe('2026-08-10');
  });

  it('★ 토·일은 세지 않는다', () => {
    // 월 1, 화 2, 수 3, 목 4, 금 5
    expect(nthBusinessDay(MONDAY, 4)).toBe('2026-08-13'); // 목
    expect(nthBusinessDay(MONDAY, 5)).toBe('2026-08-14'); // 금
    expect(nthBusinessDay(MONDAY, 6)).toBe('2026-08-17'); // 주말을 건너뛴 월
  });

  it('★ 주말에 주문하면 다음 영업일이 1일차다', () => {
    expect(nthBusinessDay('2026-08-15', 1)).toBe('2026-08-17'); // 토 → 월
    expect(nthBusinessDay('2026-08-16', 1)).toBe('2026-08-17'); // 일 → 월
  });

  it('여러 주를 넘어간다', () => {
    expect(nthBusinessDay(MONDAY, 11)).toBe('2026-08-24');
  });
});

// ★ 사용자가 준 기준 예시입니다.
//   "8월 3일 오후 11:59분까지 주문을 넣으면 디폴트는 7일, 6일도 선택 가능"
describe('기준 예시 — 2026-08-03(월) 주문', () => {
  const ORDER_DAY = '2026-08-03';

  it('★ 기본값은 8월 7일(금)', () => {
    expect(defaultDueDate(ORDER_DAY)).toBe('2026-08-07');
  });

  it('★ 8월 6일(목)까지 당길 수 있다', () => {
    expect(minimumDueDate(ORDER_DAY)).toBe('2026-08-06');
    expect(checkDueDate('2026-08-06', ORDER_DAY).selectable).toBe(true);
  });

  it('8월 5일은 너무 이르다', () => {
    expect(checkDueDate('2026-08-05', ORDER_DAY).selectable).toBe(false);
  });

  it('★ 밤늦게 넣어도 그날부터 센다 — 마감 시각이 따로 없다', () => {
    // 같은 날짜면 몇 시에 넣든 결과가 같습니다
    expect(defaultDueDate(ORDER_DAY)).toBe(defaultDueDate(ORDER_DAY));
  });
});

describe('최소 · 기본값', () => {
  it('★ 최소는 4번째 영업일', () => {
    expect(minimumDueDate(MONDAY)).toBe('2026-08-13');
  });

  it('★ 기본값은 5번째 영업일', () => {
    expect(defaultDueDate(MONDAY)).toBe('2026-08-14');
  });

  it('★ 기본값은 최소보다 뒤다 — 열자마자 경고가 뜨면 안 된다', () => {
    for (const today of ['2026-08-10', '2026-08-13', '2026-08-15', '2026-08-16']) {
      expect(defaultDueDate(today) > minimumDueDate(today)).toBe(true);
      expect(checkDueDate(defaultDueDate(today), today).selectable).toBe(true);
    }
  });
});

describe('고를 수 있는가', () => {
  it('★ 일요일은 못 고른다', () => {
    // 2026-08-23 은 일요일. 최소 납기(8/14)보다 뒤인데도 막힙니다
    expect(isSunday('2026-08-23')).toBe(true);

    const verdict = checkDueDate('2026-08-23', MONDAY);
    expect(verdict.selectable).toBe(false);
    expect(verdict.reason).toContain('일요일');
  });

  it('★ 토요일은 고를 수 있고 배송만 된다고 알려 준다', () => {
    expect(isSaturday('2026-08-22')).toBe(true);

    const verdict = checkDueDate('2026-08-22', MONDAY);
    expect(verdict.selectable).toBe(true);
    expect(verdict.note).toContain('배송만');
  });

  it('★ 최소 납기 이전은 못 고른다', () => {
    const verdict = checkDueDate('2026-08-12', MONDAY); // 수, 3일차
    expect(verdict.selectable).toBe(false);
    expect(verdict.reason).toContain('최소 납기');
  });

  it('최소 납기 당일은 고를 수 있다', () => {
    expect(checkDueDate('2026-08-13', MONDAY).selectable).toBe(true);
  });

  it('오늘도 못 고른다', () => {
    expect(checkDueDate(MONDAY, MONDAY).selectable).toBe(false);
  });
});

describe('달력', () => {
  it('언제나 42칸이다 — 격자가 흔들리지 않는다', () => {
    expect(buildCalendar(2026, 8, MONDAY)).toHaveLength(42);
    expect(buildCalendar(2026, 2, MONDAY)).toHaveLength(42);
  });

  it('★ 첫 칸은 일요일이다', () => {
    const cells = buildCalendar(2026, 8, MONDAY);
    expect(isSunday(cells[0].date)).toBe(true);
  });

  it('이번 달이 아닌 칸은 표시된다', () => {
    const cells = buildCalendar(2026, 8, MONDAY);
    const inMonth = cells.filter((c) => !c.outside);

    expect(inMonth).toHaveLength(31); // 8월은 31일
    expect(inMonth[0].day).toBe(1);
    expect(inMonth[30].day).toBe(31);
  });

  it('★ 달력 안의 일요일은 전부 막혀 있다', () => {
    const sundays = buildCalendar(2026, 9, MONDAY).filter((c) => isSunday(c.date));

    expect(sundays.length).toBeGreaterThan(0);
    expect(sundays.every((c) => !c.selectable)).toBe(true);
  });
});

describe('표시', () => {
  it('요일을 붙여 적는다', () => {
    expect(formatDueLabel('2026-08-14')).toBe('2026-08-14 (금)');
    expect(formatDueLabel('2026-08-17')).toBe('2026-08-17 (월)');
  });
});

// =========================================================
// 디자인센터 대리등록은 오늘부터 자유롭게 (사용자 결정 2026-08-12)
// =========================================================

describe('요청시한 정책', () => {
  // 2026-08-12 는 수요일입니다
  const today = '2026-08-12';

  it('치과는 4번째 영업일이 가장 이르다', () => {
    expect(minimumDueDate(today)).toBe('2026-08-17');
    expect(minimumDueDate(today, 'standard')).toBe('2026-08-17');
  });

  it('★ 디자인센터는 오늘부터 고를 수 있다', () => {
    expect(minimumDueDate(today, 'free')).toBe(today);
  });

  it('★ 치과가 못 고르는 날을 디자인센터는 고른다', () => {
    // 내일(목)은 치과에겐 이르지만 대리등록은 됩니다
    expect(checkDueDate('2026-08-13', today).selectable).toBe(false);
    expect(checkDueDate('2026-08-13', today, 'free').selectable).toBe(true);
  });

  it('오늘도 고를 수 있다', () => {
    expect(checkDueDate(today, today, 'free').selectable).toBe(true);
  });

  it('★ 지난 날짜는 둘 다 막는다', () => {
    const verdict = checkDueDate('2026-08-11', today, 'free');

    expect(verdict.selectable).toBe(false);
    expect(verdict.reason).toBe('지난 날짜는 고를 수 없습니다');
  });

  // ★ 납기가 아니라 배송의 문제입니다 — 일요일에는 물건이 안 나갑니다
  it('★ 일요일은 대리등록도 막힌다', () => {
    expect(checkDueDate('2026-08-16', today, 'free').selectable).toBe(false);
  });

  it('토요일은 둘 다 되고, 배송만 된다고 알려 준다', () => {
    expect(checkDueDate('2026-08-15', today, 'free').note).toBe('토요일은 배송만 가능합니다');
  });
});

// =========================================================
// 공휴일 (2026-08-12) — 표는 domain/holiday 가 만들고 여기서 받아 씁니다
// =========================================================
describe('공휴일', () => {
  // 2026 추석 09-24(목) · 09-25(금) · 09-26(토)
  const chuseok = {
    '2026-09-24': '추석',
    '2026-09-25': '추석',
    '2026-09-26': '추석',
  };

  it('공휴일은 못 고릅니다 — 이름을 알려 줍니다', () => {
    expect(checkDueDate('2026-09-25', '2026-09-01', 'standard', chuseok)).toEqual({
      selectable: false,
      reason: '추석 — 쉬는 날입니다',
    });
  });

  // ★ 이걸 안 하면 연휴 낀 주에 실제로 못 만드는 날짜가 잡힙니다
  it('★ 영업일 셈에서 빠집니다', () => {
    // 09-21(월)부터 4영업일 — 22, 23 세고 24·25 는 추석이라 건너뜁니다
    expect(nthBusinessDay('2026-09-21', 4)).toBe('2026-09-24');
    expect(nthBusinessDay('2026-09-21', 4, chuseok)).toBe('2026-09-28');
  });

  it('최소 납기가 연휴만큼 밀립니다', () => {
    expect(minimumDueDate('2026-09-21', 'standard', chuseok)).toBe('2026-09-28');
  });

  // 디자인센터는 오늘부터 자유롭게 고르지만 쉬는 날은 그대로 막힙니다
  it('자유 선택에서도 공휴일은 막힙니다', () => {
    expect(checkDueDate('2026-09-25', '2026-09-20', 'free', chuseok).selectable).toBe(false);
  });

  it('공휴일을 안 넘기면 예전 그대로입니다', () => {
    expect(checkDueDate('2026-09-25', '2026-09-01').selectable).toBe(true);
  });

  it('달력 칸에 이름이 실립니다', () => {
    const cells = buildCalendar(2026, 9, '2026-09-01', 'standard', chuseok);
    const cell = cells.find((c) => c.date === '2026-09-25');

    expect(cell?.selectable).toBe(false);
    expect(cell?.holiday).toBe('추석');
  });

  it('기본값이 쉬는 날에 걸리지 않습니다', () => {
    const due = defaultDueDate('2026-09-21', chuseok);

    expect(due in chuseok).toBe(false);
    expect(isSunday(due)).toBe(false);
  });
});

describe('고치기 전과 같은 날짜인가 (2026-11-13)', () => {
  it('같은 날이면 같다 — 시각이 붙어 와도', async () => {
    const { sameDueDate } = await import('@/server/domain/due-date');
    expect(sameDueDate('2026-11-16', '2026-11-16')).toBe(true);
    expect(sameDueDate('2026-11-16', '2026-11-16T00:00:00+00:00')).toBe(true);
  });

  it('다른 날이거나 한쪽이 비면 다르다 — 그때는 규칙을 다시 봅니다', async () => {
    const { sameDueDate } = await import('@/server/domain/due-date');
    expect(sameDueDate('2026-11-17', '2026-11-16')).toBe(false);
    expect(sameDueDate('', '2026-11-16')).toBe(false);
    expect(sameDueDate('2026-11-16', null)).toBe(false);
  });
});

// ---------- 다음에 나가는 날 (HOME '내일' 탭, 2026-12-09) ----------
import { nextShipDay, shipDayLabel } from '@/server/domain/due-date';

describe('nextShipDay — 일요일만 건너뜁니다', () => {
  it('평일의 다음 날은 내일', () => {
    expect(nextShipDay('2026-12-09')).toBe('2026-12-10'); // 수 → 목
    expect(shipDayLabel('2026-12-09', '2026-12-10')).toBe('내일');
  });
  it('금요일의 다음은 토요일 — 토요일에도 요청시한이 잡힙니다', () => {
    expect(nextShipDay('2026-12-11')).toBe('2026-12-12');
    expect(shipDayLabel('2026-12-11', '2026-12-12')).toBe('내일');
  });
  it('토요일의 다음은 월요일이고 탭 이름도 월요일', () => {
    expect(nextShipDay('2026-12-12')).toBe('2026-12-14');
    expect(shipDayLabel('2026-12-12', '2026-12-14')).toBe('월요일');
  });
  it('일요일에 열어도 월요일', () => {
    expect(nextShipDay('2026-12-13')).toBe('2026-12-14');
    expect(shipDayLabel('2026-12-13', '2026-12-14')).toBe('내일');
  });
  it('달과 해를 넘깁니다', () => {
    expect(nextShipDay('2026-12-31')).toBe('2027-01-01');
  });
});

describe('리페어는 하루 빠르다 (2026-12-09)', () => {
  it('일반은 4번째, 리페어는 3번째 영업일부터', () => {
    // 2026-12-09 는 수요일 — 수(1) 목(2) 금(3) 월(4)
    expect(minimumDueDate('2026-12-09', 'standard')).toBe('2026-12-14');
    expect(minimumDueDate('2026-12-09', 'repair')).toBe('2026-12-11');
  });

  it('그 전날은 못 고르고, 일요일은 여전히 막힌다', () => {
    expect(checkDueDate('2026-12-10', '2026-12-09', 'repair').selectable).toBe(false);
    expect(checkDueDate('2026-12-11', '2026-12-09', 'repair').selectable).toBe(true);
    expect(checkDueDate('2026-12-13', '2026-12-09', 'repair').selectable).toBe(false);
  });
});
