// =========================================================
// 놓을 위치: tests/domain/center-mobile.test.ts
// 기준: 사용자 요청 2026-09-06 — 센터 관리자 폰 화면 (문의·승인·주문 찾기)
// =========================================================

import { describe, it, expect } from 'vitest';
import {
  centerCards,
  flowHint,
  matchesOrder,
  teethLine,
  itemLine,
  SEARCH_DAYS,
} from '@/server/domain/center-mobile';
import { FALLBACK_TYPES } from '@/server/domain/prosthesis';

describe('홈 카드', () => {
  it('관리자는 넷 — 문의·승인·대화·주문 찾기 순', () => {
    const cards = centerCards({ contacts: 2, signups: 1, chats: 3 }, true);
    expect(cards.map((c) => c.key)).toEqual(['contacts', 'signups', 'chats', 'orders']);
    expect(cards[0].count).toBe(2);
    expect(cards[1].count).toBe(1);
    expect(cards[2].count).toBe(3);
    expect(cards[3].count).toBeNull();
  });

  /*
    ★ 디자이너에게는 대화와 주문 찾기입니다. 승인·문의는 자기 일이
      아니고, 보이면 눌러 봐야 404 입니다. 대화는 전원 — 치과가 말을
      걸면 담당 디자이너가 답합니다 (2026-09-06).
  */
  it('★ 디자이너는 대화·주문 찾기 둘', () => {
    const cards = centerCards({ contacts: 5, signups: 5, chats: 0 }, false);
    expect(cards.map((c) => c.key)).toEqual(['chats', 'orders']);
  });

  it('기다리는 게 있으면 말이 달라집니다', () => {
    expect(centerCards({ contacts: 1, signups: 0, chats: 0 }, true)[0].hint).toContain('전화');
    expect(centerCards({ contacts: 0, signups: 0, chats: 0 }, true)[0].hint).toContain('없습니다');
    expect(centerCards({ contacts: 0, signups: 0, chats: 2 }, false)[0].hint).toContain('기다리는');
  });
});

// ---------------------------------------------------------
// FlowTemp 카드 (사용자 요청 2026-12-08 — "센터 핸드폰으로도 FlowTemp 볼 수 있게")
// ---------------------------------------------------------
describe('FlowTemp 카드', () => {
  const base = { contacts: 0, signups: 0, chats: 0 };

  it('관리자에게는 승인 다음, 대화 앞에 선다', () => {
    const cards = centerCards({ ...base, flow: { trouble: 1, running: 2 } }, true);
    expect(cards.map((c) => c.key)).toEqual(['contacts', 'signups', 'flowtemp', 'chats', 'orders']);
    expect(cards[2].href).toBe('/m/flowtemp');
  });

  it('★ 숫자는 멈춘 것 — 도는 것은 숫자로 안 올린다', () => {
    expect(centerCards({ ...base, flow: { trouble: 0, running: 3 } }, true)[2].count).toBe(0);
    expect(centerCards({ ...base, flow: { trouble: 2, running: 3 } }, true)[2].count).toBe(2);
  });

  it('★ 디자이너에게는 없다 — PC 메뉴와 같은 규칙', () => {
    const cards = centerCards({ ...base, flow: { trouble: 5, running: 5 } }, false);
    expect(cards.map((c) => c.key)).toEqual(['chats', 'orders']);
  });

  it('★ 못 읽었으면 숫자 없이 선다 — 0 으로 보이면 멈춘 게 없는 줄 안다', () => {
    const card = centerCards({ ...base, flow: null }, true)[2];
    expect(card.key).toBe('flowtemp');
    expect(card.count).toBeNull();
    expect(card.hint).toContain('읽지 못했습니다');
  });

  it('한 줄 말', () => {
    expect(flowHint({ trouble: 1, running: 0 })).toBe('멈춘 임시치아가 있습니다');
    expect(flowHint({ trouble: 1, running: 2 })).toContain('도는 것 2건');
    expect(flowHint({ trouble: 0, running: 2 })).toContain('2건이 돌고');
    expect(flowHint({ trouble: 0, running: 0 })).toContain('없습니다');
  });
});

describe('폰 FlowTemp 화면', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const page = readFileSync('src/app/(mobile)/m/flowtemp/page.tsx', 'utf8');

  it('★ 관리자만 연다', () => {
    expect(page).toContain("requireManagerSector('design_center')");
  });

  it('★ 보기만 — 지우기·파일 받기 단추를 싣지 않는다', () => {
    expect(page).not.toContain('FlowRowActions');
  });

  it('주문을 누르면 폰 주문 화면으로 간다 (PC 화면이 아니라)', () => {
    expect(page).toContain('href={`/m/orders/${r.orderId}`}');
  });

  it('색과 때 적는 법은 PC 화면과 한 곳에서 가져온다', () => {
    const pc = readFileSync('src/app/design/flowtemp/page.tsx', 'utf8');
    for (const src of [page, pc]) expect(src).toContain("from '@/components/flowtemp/look'");
  });
});

describe('주문 찾기', () => {
  const row = { order_no: 'ORD-260906-003', clinic_name: '미사치과', patient_label: '김민서' };

  it('치과·환자·주문번호 어디든 걸립니다', () => {
    expect(matchesOrder(row, '미사')).toBe(true);
    expect(matchesOrder(row, '민서')).toBe(true);
    expect(matchesOrder(row, '003')).toBe(true);
    expect(matchesOrder(row, '강남')).toBe(false);
  });

  // ★ 전화 받으면서 한 손으로 치는 자리 — 초성이 되어야 합니다
  it('★ 초성으로도', () => {
    expect(matchesOrder(row, 'ㅁㅅ')).toBe(true);
    expect(matchesOrder(row, 'ㄱㅁㅅ')).toBe(true);
  });

  it('기간은 석 달', () => {
    expect(SEARCH_DAYS).toBe(90);
  });
});

describe('치식·항목 줄', () => {
  // ★ 치식도 순서(18→11, 21→28)라 12 가 11 앞에 섭니다 — 목록 규칙 그대로입니다
  it('치식은 목록 규칙 그대로, 폰틱은 X', () => {
    expect(teethLine([{ tooth: 11, isPontic: false }, { tooth: 12, isPontic: true }])).toBe('X, 11');
    expect(teethLine([])).toBe('치식 없음');
  });

  /*
    ★ 전화로 "어떤 종류예요" 에 답하는 줄입니다. 코드가 아니라 약어로 —
      'CR/ZIR' 은 아무도 못 읽습니다.
  */
  it('★ 항목은 약어로', () => {
    const type = FALLBACK_TYPES[0];
    const material = type.materials[0];
    const line = itemLine(FALLBACK_TYPES, {
      tooth_number: 26,
      type_code: type.code,
      material_code: material.code,
      is_pontic: false,
    });
    expect(line.startsWith('#26 · ')).toBe(true);
    expect(line).not.toContain(`${type.code}/${material.code}`);
  });

  it('카탈로그에 없으면 코드 그대로 — 화면이 죽지 않게', () => {
    const line = itemLine(FALLBACK_TYPES, {
      tooth_number: 1,
      type_code: 'ZZ',
      material_code: 'QQ',
      is_pontic: true,
    });
    expect(line).toBe('#1 · ZZ/QQ (폰틱)');
  });
});

describe('홈 카드 — 수거 (2026-12-09)', () => {
  it('수를 넘기면 승인 다음에 서고, 디자이너에게는 없다', () => {
    const manager = centerCards({ contacts: 0, signups: 0, chats: 0, pickups: 2 }, true);
    expect(manager.map((c) => c.key)).toEqual(['contacts', 'signups', 'pickups', 'chats', 'orders']);
    expect(manager[2].count).toBe(2);

    const staff = centerCards({ contacts: 0, signups: 0, chats: 0, pickups: 0 }, false);
    expect(staff.map((c) => c.key)).toEqual(['chats', 'orders']);
  });
});
