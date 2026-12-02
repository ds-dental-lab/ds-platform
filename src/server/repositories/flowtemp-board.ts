// =========================================================
// 놓을 위치: src/server/repositories/flowtemp-board.ts
//
// 센터 FlowTemp 화면이 읽는 것 — 최근 임시치아 작업 줄 전부 (2026-12-02).
//
// ★ 관리자 열쇠로 읽습니다. 부르는 화면이 **센터 관리자인지 먼저** 확인합니다
//   (requireManagerSector) — 여기는 그 뒤에만 불립니다.
// ★ 그 센터의 주문만 읽습니다(design_org_id). 지금은 센터가 하나지만, 기공소가 구독해
//   들어오면 여럿이 됩니다 — 남의 센터 것이 섞이지 않게 처음부터 가릅니다.
// ★ 읽기가 실패하면 **빈 목록이 아니라 실패**를 돌려줍니다. 빈 목록은 "돌고 있는 것이 없다"
//   로 읽혀서, 못 읽은 것과 구별이 안 됩니다.
// =========================================================

import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAutoStep, isDesignStage, type AutoJob } from '@/server/domain/auto-print';
import type { FlowJob } from '@/server/domain/flowtemp-board';

/** 며칠 치를 보여 줄까 */
export const FLOW_BOARD_DAYS = 31;
const MAX_ROWS = 300;

/**
 * 센터가 FlowTemp 목록에서 지운 줄 — 이 사건이 있는 주문은 화면에 안 나옵니다 (2026-12-02).
 * ★ 주문·작업 줄은 그대로입니다. 이 사건을 안 읽으면 다시 보입니다.
 */
export const FLOW_HIDDEN_EVENT = 'order.auto_print.board_hidden';

/** 설계 일꾼이 주문에 올리는 설계 파일의 이름 머리 */
const DESIGN_FILE_PREFIX = '자동디자인';

export type FlowBoardResult = { ok: true; now: number; jobs: FlowJob[] } | { ok: false; error: string };

export async function flowBoard(designOrgId: string): Promise<FlowBoardResult> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - FLOW_BOARD_DAYS * 86400_000).toISOString();

  const { data, error } = await admin
    .from('auto_jobs')
    .select(
      'order_id, step, design_stage, design_note, design_tries, bed_cleared_at, percent, failed_at, failed_reason, ' +
        'finished_at, started_at, remaining_min, layer_now, layer_total, dismissed_at, created_at, ' +
        'orders!inner(order_no, status, patient_label, design_org_id, deleted_at, ' +
        'clinic:organizations!orders_clinic_org_id_fkey(name), order_items(tooth_number))',
    )
    .eq('orders.design_org_id', designOrgId)
    .is('orders.deleted_at', null)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(MAX_ROWS);

  if (error || !data) return { ok: false, error: error?.message ?? '작업 줄을 읽지 못했습니다' };

  type Raw = {
    order_id: string;
    step: string;
    design_stage: string | null;
    design_note: string | null;
    design_tries: number | null;
    bed_cleared_at: string | null;
    percent: number | null;
    failed_at: string | null;
    failed_reason: string | null;
    finished_at: string | null;
    started_at: string | null;
    remaining_min: number | null;
    layer_now: number | null;
    layer_total: number | null;
    dismissed_at: string | null;
    created_at: string;
    orders: {
      order_no: string;
      status: string;
      patient_label: string;
      clinic: { name: string } | null;
      order_items: { tooth_number: number }[] | null;
    };
  };
  const rows = (data as unknown as Raw[]).filter((r) => isAutoStep(r.step));
  if (rows.length === 0) return { ok: true, now: Date.now(), jobs: [] };

  const orderIds = rows.map((r) => r.order_id);

  // 설계 파일이 올라온 때 — 주문마다 가장 **나중** 것 (다시 뽑으면 새로 올라옵니다)
  const { data: files, error: fileError } = await admin
    .from('order_files')
    .select('id, order_id, created_at, file_name')
    .in('order_id', orderIds)
    .is('deleted_at', null)
    .like('file_name', `${DESIGN_FILE_PREFIX}%`);
  if (fileError) return { ok: false, error: fileError.message };

  const designedAt = new Map<string, string>();
  const designFileId = new Map<string, string>();
  for (const f of (files ?? []) as { id: string; order_id: string; created_at: string }[]) {
    const seen = designedAt.get(f.order_id);
    if (!seen || f.created_at > seen) {
      designedAt.set(f.order_id, f.created_at);
      designFileId.set(f.order_id, f.id);
    }
  }

  // 다시 뽑기·일시 정지 횟수 — 지워지지 않는 사건 줄에서 셉니다
  const { data: events, error: eventError } = await admin
    .from('domain_events')
    .select('aggregate_id, event_type')
    .in('aggregate_id', orderIds)
    .in('event_type', ['order.auto_print.reprint', 'order.auto_print.paused', FLOW_HIDDEN_EVENT]);
  if (eventError) return { ok: false, error: eventError.message };

  const reprints = new Map<string, number>();
  const pauses = new Map<string, number>();
  const hidden = new Set<string>();
  for (const e of (events ?? []) as { aggregate_id: string; event_type: string }[]) {
    if (e.event_type === FLOW_HIDDEN_EVENT) {
      hidden.add(e.aggregate_id);
      continue;
    }
    const into = e.event_type === 'order.auto_print.reprint' ? reprints : pauses;
    into.set(e.aggregate_id, (into.get(e.aggregate_id) ?? 0) + 1);
  }

  // ★ 센터가 목록에서 지운 줄은 여기서 뺍니다 — 위쪽 묶음·치과별 건수에서도 함께 빠집니다
  const jobs: FlowJob[] = rows.filter((r) => !hidden.has(r.order_id)).map((r) => {
    const job: AutoJob = {
      step: r.step as AutoJob['step'],
      bedClearedAt: r.bed_cleared_at,
      percent: r.percent,
      failedAt: isAutoStep(r.failed_at) ? r.failed_at : null,
      failedReason: r.failed_reason,
      designNote: r.design_note,
      designStage: isDesignStage(r.design_stage) ? r.design_stage : null,
      finishedAt: r.finished_at,
      startedAt: r.started_at,
      remainingMin: r.remaining_min,
      layerNow: r.layer_now,
      layerTotal: r.layer_total,
    };
    return {
      orderId: r.order_id,
      orderNo: r.orders.order_no,
      orderStatus: r.orders.status,
      clinicName: r.orders.clinic?.name ?? '—',
      patientLabel: r.orders.patient_label,
      teeth: [...new Set((r.orders.order_items ?? []).map((i) => i.tooth_number))].sort((a, b) => a - b),
      createdAt: r.created_at,
      designedAt: designedAt.get(r.order_id) ?? null,
      designFileId: designFileId.get(r.order_id) ?? null,
      dismissedAt: r.dismissed_at,
      designTries: r.design_tries ?? 0,
      reprints: reprints.get(r.order_id) ?? 0,
      pauses: pauses.get(r.order_id) ?? 0,
      job,
    };
  });

  return { ok: true, now: Date.now(), jobs };
}
