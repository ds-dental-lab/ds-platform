// exocad 옆 메모 창에 실어 보내는 것 (2026-12-02)
import { describe, expect, it } from 'vitest';
import { EMPTY_FIT_VALUES, fitMemo, hasFitMemo, type FitValues } from '@/server/domain/fit-value';

const values = (over: Partial<FitValues> = {}): FitValues => ({ ...EMPTY_FIT_VALUES, ...over });
const base = { clinicName: '행복치과', orderNote: null, lastChangedAt: null, today: '2026-12-02' };

describe('메모 창에 실을 것', () => {
  it('★ 적어 둔 수치만 — 빈 칸은 보내지 않습니다', () => {
    const memo = fitMemo({ ...base, values: values({ naturalTooth: 0.04, contactAdj: -0.05 }) });
    expect(memo.numbers).toEqual([
      { label: '자연치', value: '0.04' },
      { label: '맞결', value: '-0.05' },
    ]);
  });

  it('치과 메모·임플란트 메모·주문 메모를 그대로, 빈 글은 없는 것으로', () => {
    const memo = fitMemo({
      ...base,
      values: values({ note: '  컨택 타이트하게 ', implantNote: '   ' }),
      orderNote: '교합 낮게',
    });
    expect(memo.note).toBe('컨택 타이트하게');
    expect(memo.implantNote).toBeNull();
    expect(memo.orderNote).toBe('교합 낮게');
  });

  it('내면값이 7일 안에 바뀌었으면 그 날짜를 싣습니다', () => {
    expect(fitMemo({ ...base, values: values(), lastChangedAt: '2026-12-01T03:00:00Z' }).changedOn).toBe('2026-12-01');
    expect(fitMemo({ ...base, values: values(), lastChangedAt: '2026-10-01T03:00:00Z' }).changedOn).toBeNull();
  });

  it('값을 한 번도 안 적은 치과도 주문 메모는 보냅니다', () => {
    const memo = fitMemo({ ...base, values: null, orderNote: '급합니다' });
    expect(memo.numbers).toEqual([]);
    expect(hasFitMemo(memo)).toBe(true);
  });
});

describe('창을 띄울 것이 있는가', () => {
  it('★ 아무것도 없으면 안 띄웁니다 — 빈 창이 화면을 가리지 않게', () => {
    expect(hasFitMemo(fitMemo({ ...base, values: null }))).toBe(false);
    expect(hasFitMemo(fitMemo({ ...base, values: values() }))).toBe(false);
  });

  it('하나라도 있으면 띄웁니다', () => {
    expect(hasFitMemo(fitMemo({ ...base, values: values({ hook: true }) }))).toBe(true);
    expect(hasFitMemo(fitMemo({ ...base, values: values({ note: '메모' }) }))).toBe(true);
    expect(hasFitMemo(fitMemo({ ...base, values: values({ pmma: 0.08 }) }))).toBe(true);
  });
});
