// =========================================================
// 놓을 위치: src/server/actions/repair.ts
//
// 리페어 신청 창구. 검증은 서비스 계층에서 합니다.
// =========================================================

'use server';

import { revalidatePath } from 'next/cache';
import { getSession } from '@/server/policies/session';
import { listRepairableOrders, type RepairableOrder } from '@/server/repositories/repair';
import {
  requestRepair,
  type RepairInput,
  type RepairResult,
} from '@/server/services/repair';

export async function submitRepair(input: RepairInput): Promise<RepairResult> {
  const result = await requestRepair(input);

  if (result.ok) {
    // 새 주문이 생겼으므로 세 섹터의 목록이 모두 달라집니다
    revalidatePath('/clinic/orders', 'layout');
    revalidatePath('/design/orders', 'layout');
    revalidatePath('/lab/orders', 'layout');
  }

  return result;
}

/**
 * 리페어할 주문 찾기 — 치과의 첫 화면과 수거 요청 창이 씁니다 (2026-12-09).
 * ★ 치과만. 자기 주문만 (저장소가 치과로 거르고, DB 도 남의 주문을 안 줍니다).
 */
export async function searchRepairableOrders(query: string): Promise<RepairableOrder[]> {
  if (typeof query !== 'string') return [];

  const session = await getSession();
  if (!session?.orgId || session.orgType !== 'clinic') return [];

  return listRepairableOrders(session.orgId, query);
}
