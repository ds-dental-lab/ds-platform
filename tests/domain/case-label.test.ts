// =========================================================
// 놓을 위치: tests/domain/case-label.test.ts
// 보철 케이스 라벨 (사용자 요청 2026-12-08 — "보철 케이스에 붙이고 센터가 뽑아")
// =========================================================

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  caseLabel,
  canPrintCaseLabel,
  labelDue,
  labelLines,
  CASE_LABEL_MAX_LINES,
} from '@/server/domain/case-label';
import { FALLBACK_TYPES } from '@/server/domain/prosthesis';

const zir = (tooth: number) => ({ tooth_number: tooth, type_code: 'crown', material_code: 'zirconia' });

describe('누가 뽑나', () => {
  it('센터만', () => {
    expect(canPrintCaseLabel(['design_center'])).toBe(true);
    expect(canPrintCaseLabel(['lab'])).toBe(false);
    expect(canPrintCaseLabel(['clinic'])).toBe(false);
  });
});

describe('시한', () => {
  it('월/일과 요일', () => {
    expect(labelDue('2026-12-11')).toBe('12/11 (금)');
    expect(labelDue('2026-12-08')).toBe('12/8 (화)');
  });
  it('못 읽으면 받은 그대로', () => {
    expect(labelDue('미정')).toBe('미정');
    expect(labelDue(null)).toBe('');
  });
});

describe('제품 줄', () => {
  it('같은 제품은 한 줄로 — 치아는 작은 것부터', () => {
    const lines = labelLines(FALLBACK_TYPES, [zir(17), zir(16)]);
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith('16, 17 ')).toBe(true);
  });

  it('제품이 다르면 줄이 갈린다', () => {
    const lines = labelLines(FALLBACK_TYPES, [zir(16), { tooth_number: 26, type_code: 'inlay', material_code: 'hybrid' }]);
    expect(lines).toHaveLength(2);
  });

  it('카탈로그에 없는 제품도 죽지 않는다', () => {
    expect(labelLines(FALLBACK_TYPES, [{ tooth_number: 11, type_code: 'x', material_code: 'y' }])).toEqual(['11 x/y']);
  });
});

describe('라벨', () => {
  const order = {
    clinic_name: '테스트치과',
    patient_label: '홍길동',
    order_no: 'ORD-261208-001',
    due_date: '2026-12-11',
    items: [zir(16)],
  };

  it('치과·환자·주문번호·시한이 실린다', () => {
    const label = caseLabel(FALLBACK_TYPES, order);
    expect(label.clinic).toBe('테스트치과');
    expect(label.patient).toBe('홍길동');
    expect(label.orderNo).toBe('ORD-261208-001');
    expect(label.due).toBe('12/11 (금)');
    expect(label.mark).toBe('');
  });

  it('리메이크는 표시가 붙는다', () => {
    expect(caseLabel(FALLBACK_TYPES, { ...order, is_remake: true, remake_seq: 2 }).mark).toBe('R2');
  });

  it('제품 줄이 많으면 접는다', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map((m, i) => ({ tooth_number: 11 + i, type_code: 't', material_code: m }));
    const label = caseLabel(FALLBACK_TYPES, { ...order, items });
    expect(label.lines).toHaveLength(CASE_LABEL_MAX_LINES);
    expect(label.more).toBe(5 - CASE_LABEL_MAX_LINES);
  });
});

describe('★ 케이스는 치과까지 간다 — 실으면 안 되는 것', () => {
  const sheet = readFileSync('src/components/order/CaseLabelSheet.tsx', 'utf8');
  const domain = readFileSync('src/server/domain/case-label/index.ts', 'utf8');
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('금액이 없다', () => {
    for (const src of [sheet, domain]) expect(code(src)).not.toMatch(/price|amount|₩|단가/i);
  });

  it('기공소 이름이 없다', () => {
    for (const src of [sheet, domain]) expect(code(src)).not.toMatch(/lab_name|lab_org/);
  });

  it('주소도 센터만 연다', () => {
    const page = readFileSync('src/app/design/orders/[orderId]/label/page.tsx', 'utf8');
    expect(page).toContain("requireSector('design_center')");
    expect(page).toContain('canPrintCaseLabel(order.roles)');
  });
});
