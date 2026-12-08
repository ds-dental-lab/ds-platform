// =========================================================
// 놓을 위치: src/server/domain/case-label/index.ts
//
// 보철 케이스에 붙이는 라벨 (사용자 요청 2026-12-08 — "보철 케이스에 붙이고 센터가 뽑아").
//
// ★ 쓸모는 하나 — **이 케이스가 어느 치과 누구 것인지** 한눈에. 그래서 치과와 환자가 제일 큽니다.
// ★ 금액이 없습니다. 케이스는 치과까지 갑니다 (기공의뢰서와 같은 원칙).
// ★ 기공소 이름이 없습니다. 치과가 읽는 것에 기공소를 적지 않습니다.
// ★ 라벨 프린터는 아직 없습니다 (창업자금 뒤에 삼). 지금은 A4 에 **실제 크기**로 찍어
//   일반 프린터·A4 라벨지로 시험합니다. 기계가 오면 종이 크기(@page)만 바꿉니다.
// =========================================================

import { buildAbbr, type ProsthesisCatalog } from '../prosthesis';
import type { Sector } from '../order-status';

/** 라벨 크기(mm). 기계를 정하면 여기만 바꿉니다 */
export const CASE_LABEL_MM = { width: 60, height: 40 } as const;

/** 제품 줄은 이만큼만 — 넘치면 '외 N' 으로 접습니다. 작은 종이라 다 적으면 글자가 안 읽힙니다 */
export const CASE_LABEL_MAX_LINES = 3;

/** 센터만 뽑습니다 (사용자 결정 2026-12-08). 자리로 가릅니다 — 관리자·사용자 구분 없음 */
export function canPrintCaseLabel(roles: Sector[]): boolean {
  return roles.includes('design_center');
}

export interface CaseLabelItem {
  tooth_number: number;
  type_code: string;
  material_code: string;
  is_pontic?: boolean | null;
}

export interface CaseLabel {
  clinic: string;
  patient: string;
  orderNo: string;
  /** '12/11 (목)' — 요청시한 */
  due: string;
  /** '16, 17 Zir-Cr' 같은 줄. 같은 제품은 한 줄로 묶습니다 */
  lines: string[];
  /** 접힌 제품 줄 수 (0 이면 다 보임) */
  more: number;
  /** 리메이크면 'R1' 같은 표시, 아니면 '' */
  mark: string;
}

const DAY = ['일', '월', '화', '수', '목', '금', '토'];

/** 'YYYY-MM-DD' → '12/11 (목)'. 못 읽으면 받은 그대로 */
export function labelDue(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return iso ?? '';
  const [, y, mo, d] = m;
  // ★ 정오로 잡습니다 — 자정이면 시간대에 따라 하루가 밀립니다
  const day = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), 12)).getUTCDay();
  return `${Number(mo)}/${Number(d)} (${DAY[day]})`;
}

/**
 * 제품 줄 — 같은 제품끼리 치아를 묶습니다. 폰틱도 같은 줄에 치아 번호로 들어갑니다
 * (케이스에 든 것은 한 덩어리입니다).
 */
export function labelLines(catalog: ProsthesisCatalog, items: CaseLabelItem[]): string[] {
  const groups: { abbr: string; teeth: number[] }[] = [];

  for (const item of [...items].sort((a, b) => a.tooth_number - b.tooth_number)) {
    const abbr = buildAbbr(catalog, item.type_code, item.material_code);
    const group = groups.find((g) => g.abbr === abbr);
    if (group) {
      if (!group.teeth.includes(item.tooth_number)) group.teeth.push(item.tooth_number);
    } else {
      groups.push({ abbr, teeth: [item.tooth_number] });
    }
  }

  return groups.map((g) => `${g.teeth.join(', ')} ${g.abbr}`);
}

export function caseLabel(
  catalog: ProsthesisCatalog,
  order: {
    clinic_name: string | null;
    patient_label: string;
    order_no: string;
    due_date: string | null;
    is_remake?: boolean | null;
    remake_seq?: number | null;
    items: CaseLabelItem[];
  },
): CaseLabel {
  const all = labelLines(catalog, order.items);
  const lines = all.slice(0, CASE_LABEL_MAX_LINES);

  return {
    clinic: order.clinic_name?.trim() || '치과 미정',
    patient: order.patient_label,
    orderNo: order.order_no,
    due: labelDue(order.due_date),
    lines,
    more: all.length - lines.length,
    mark: order.is_remake ? `R${order.remake_seq ?? ''}` : '',
  };
}
