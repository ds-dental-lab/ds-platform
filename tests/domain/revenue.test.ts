// =========================================================
// 놓을 위치: tests/domain/revenue.test.ts
// 기준: 사용자 요청 2026-12-10 — 매출 통계 (월 매출 · 전월 대비 · 품목별 · 거래처별)
// =========================================================

import { describe, it, expect } from 'vitest';
import {
  daysIn,
  dailySeries,
  cumulative,
  compareDay,
  compare,
  tallyProducts,
  tallyClinicSales,
  countOrders,
  won,
  type SaleRow,
} from '@/server/domain/revenue';

function row(over: Partial<SaleRow>): SaleRow {
  return {
    orderId: 'o1',
    day: '2026-12-03',
    clinicOrgId: 'c1',
    clinicName: '가치과',
    productKey: 'crown/zir',
    productName: '크라운 · 지르코니아',
    kind: 'new',
    amount: 50000,
    unpriced: false,
    ...over,
  };
}

describe('달의 날 수', () => {
  it('윤년 2월까지', () => {
    expect(daysIn('2026-12')).toBe(31);
    expect(daysIn('2026-11')).toBe(30);
    expect(daysIn('2028-02')).toBe(29);
  });
});

describe('날마다의 매출', () => {
  it('배송일 자리에 더하고 다른 달은 뺍니다', () => {
    const s = dailySeries(
      [row({}), row({ amount: 20000 }), row({ day: '2026-12-31', amount: 7 }), row({ day: '2026-11-03' })],
      '2026-12',
    );
    expect(s).toHaveLength(31);
    expect(s[2]).toBe(70000);
    expect(s[30]).toBe(7);
    expect(s.reduce((a, b) => a + b, 0)).toBe(70007);
  });

  it('쌓아 올립니다', () => {
    expect(cumulative([1, 0, 2, 3])).toEqual([1, 1, 3, 6]);
  });
});

describe('전월 대비', () => {
  it('이번 달이면 오늘까지, 지난 달이면 말일까지 견줍니다', () => {
    expect(compareDay('2026-12', '2026-12-10')).toBe(10);
    expect(compareDay('2026-11', '2026-12-10')).toBe(30);
  });

  it('같은 날까지의 누적끼리 견줍니다 — 지난달 뒤쪽은 안 셉니다', () => {
    const c = compare([10, 10, 10], [5, 5, 100], 2);
    expect(c).toMatchObject({ now: 20, before: 10, diff: 10, percent: 100 });
  });

  it('지난달이 0이면 비율을 안 냅니다', () => {
    expect(compare([10], [0], 1).percent).toBeNull();
  });

  it('지난달이 더 짧으면 말일까지입니다', () => {
    expect(compare([1, 1, 1], [4, 4], 3)).toMatchObject({ now: 3, before: 8 });
  });

  it('줄었으면 음수', () => {
    expect(compare([50], [200], 1)).toMatchObject({ diff: -150, percent: -75 });
  });
});

describe('품목별', () => {
  it('리메이크·리페어는 건수에만 들어갑니다', () => {
    const t = tallyProducts(
      [
        row({}),
        row({ orderId: 'o2', kind: 'remake', amount: 0 }),
        row({ orderId: 'o3', kind: 'repair', amount: 0 }),
        row({ orderId: 'o4', productKey: 'inlay/zir', productName: '인레이', amount: 90000 }),
      ],
      [row({ amount: 30000 })],
    );

    expect(t.map((x) => x.key)).toEqual(['inlay/zir', 'crown/zir']); // 매출 큰 것부터
    expect(t[1]).toMatchObject({ amount: 50000, prevAmount: 30000, made: 3, prevMade: 1, fresh: 1, remakes: 1, repairs: 1 });
  });

  it('이번 달에 없는 품목은 줄을 안 만듭니다', () => {
    expect(tallyProducts([], [row({})])).toEqual([]);
  });

  it('단가 없는 제품이 섞이면 표시합니다', () => {
    expect(tallyProducts([row({ unpriced: true, amount: 0 })], [])[0].unpriced).toBe(true);
  });
});

describe('거래처별', () => {
  it('보철이 여럿이어도 주문은 한 건입니다', () => {
    const t = tallyClinicSales(
      [row({}), row({}), row({ orderId: 'o2', clinicOrgId: 'c2', clinicName: '나치과', amount: 300000 })],
      [row({ amount: 1 })],
    );
    expect(t[0]).toMatchObject({ name: '나치과', amount: 300000, orders: 1, prevAmount: 0 });
    expect(t[1]).toMatchObject({ name: '가치과', amount: 100000, orders: 1, prevAmount: 1 });
  });

  it('주문 수', () => {
    expect(countOrders([row({}), row({}), row({ orderId: 'o2' })])).toBe(2);
  });
});

describe('금액 글', () => {
  it('천 단위 쉼표', () => {
    expect(won(160881076)).toBe('160,881,076원');
    expect(won(0)).toBe('0원');
  });
});
