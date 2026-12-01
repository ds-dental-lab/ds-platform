// 처리방침·약관이 실제 동작과 어긋났던 문장들 (2026-12-01 대조)
// 시스템을 바꾸면 문서도 같이 바꿔야 합니다 — 여기서 걸립니다.
import { describe, expect, it } from 'vitest';
import { PROCESSORS, PURPOSES, SAFEGUARDS } from '@/server/domain/privacy';
import { CHAPTERS } from '@/server/domain/terms';

const terms = JSON.stringify(CHAPTERS);
const privacy = JSON.stringify({ PROCESSORS, PURPOSES, SAFEGUARDS });

describe('약관', () => {
  it('★ 단가는 배송한 날 기준입니다 — 정산이 그렇게 셉니다 (domain/pricing)', () => {
    expect(terms).toContain('그 보철을 배송한 날에 적용되던 단가');
    expect(terms).not.toContain('등록한 때에 정해져 있던 단가');
  });
});

describe('처리방침', () => {
  it('★ 대체 문자는 끈 기능이라 수탁 업무에 적지 않습니다 (2026-12-01)', () => {
    expect(privacy).not.toContain('대체 문자');
  });

  it('알림톡에 실리는 것을 다 적습니다 — 치과명·환자 이름·치식', () => {
    const row = PROCESSORS.find((p) => p.name.includes('알리고'))!;
    for (const word of ['치과명', '환자 이름', '치식']) expect(row.work).toContain(word);
  });

  it('★ 홈페이지 상담 채팅(채널톡)이 수탁자 표와 쿠키 조항에 있습니다', () => {
    expect(PROCESSORS.some((p) => p.name.includes('채널톡'))).toBe(true);
    const cookie = SAFEGUARDS.find((s) => s.title === '쿠키의 사용')!;
    expect(cookie.body).toContain('채널톡');
    expect(cookie.body).not.toContain('추적 도구는 쓰지 않습니다');
  });

  it('저절로 남는 기록과 치과 PC 프로그램이 읽는 것이 항목 표에 있습니다', () => {
    const text = JSON.stringify(PURPOSES);
    expect(text).toContain('열람·내려받기 기록');
    expect(text).toContain('PC 이름');
  });

  it("'앱 푸시' 가 아니라 웹 푸시입니다", () => {
    expect(privacy).not.toContain('앱 푸시');
    expect(terms).not.toContain('앱 푸시');
  });
});
