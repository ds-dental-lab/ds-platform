// FlowTemp 운영 점검에서 넣은 것 둘 (2026-12-02)
import { describe, expect, it } from 'vitest';
import { designVerdict, stallAdvice, stallKind } from '@/server/domain/auto-print';
import { CREDITS_LOW, creditsLow, justCreditsLow, sanitizeStatus } from '@/server/domain/device-health';

const BITE = '위아래 스캔이 맞물리지 않아 교합을 맞추지 못했습니다 — 교합(바이트)을 다시 스캔해 올려 주세요';

describe('교합을 못 맞춘 건 — 출력하지 않고 치과에 재스캔을 부탁합니다', () => {
  it('★ 스캔 문제로 읽습니다', () => {
    expect(stallKind(BITE)).toBe('scan');
  });

  it('★ 포기하지 않고 새 스캔을 기다립니다 — 다시 올리면 이어서 합니다', () => {
    expect(designVerdict(BITE, 0)).toBe('wait_scan');
    expect(designVerdict(BITE, 5)).toBe('wait_scan');
  });

  it('치과에는 무엇을 다시 찍어야 하는지 말합니다', () => {
    const advice = stallAdvice(BITE);
    expect(advice.what).toContain('맞물려 있지 않습니다');
    expect(advice.todo).toContain('교합(바이트)을 다시 스캔');
  });
});

describe('남은 내보내기 횟수 — 떨어지기 전에 한 번 알립니다', () => {
  it('일꾼이 보낸 숫자만 받습니다', () => {
    expect(sanitizeStatus({ kind: 'design', credits: 12 }).credits).toBe(12);
    expect(sanitizeStatus({ kind: 'design', credits: '12' }).credits).toBeUndefined();
    expect(sanitizeStatus({ kind: 'design', credits: -1 }).credits).toBeUndefined();
    expect(sanitizeStatus({ kind: 'design' }).credits).toBeUndefined();
  });

  it(`${CREDITS_LOW}건 이하면 모자란 것입니다`, () => {
    expect(creditsLow({ credits: CREDITS_LOW })).toBe(true);
    expect(creditsLow({ credits: 0 })).toBe(true);
    expect(creditsLow({ credits: CREDITS_LOW + 1 })).toBe(false);
  });

  it('★ 횟수를 모르면 모자라다고 하지 않습니다 — 무제한 요금제나 옛 일꾼', () => {
    expect(creditsLow({})).toBe(false);
    expect(creditsLow(null)).toBe(false);
  });

  it('★ 처음 모자라진 보고에만 알립니다 — 1분마다 울리지 않게', () => {
    expect(justCreditsLow({ credits: 6 }, { credits: 5 })).toBe(true);
    expect(justCreditsLow({ credits: 5 }, { credits: 4 })).toBe(false);
    expect(justCreditsLow({ credits: 4 }, { credits: 4 })).toBe(false);
  });

  it('채웠다가 다시 떨어지면 또 알립니다', () => {
    expect(justCreditsLow({ credits: 30 }, { credits: 5 })).toBe(true);
  });

  it('앞 보고에 횟수가 없었으면 한 번 알립니다', () => {
    expect(justCreditsLow({}, { credits: 3 })).toBe(true);
    expect(justCreditsLow(null, { credits: 3 })).toBe(true);
  });
});
