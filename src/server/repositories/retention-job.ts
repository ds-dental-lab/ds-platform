// =========================================================
// 놓을 위치: src/server/repositories/retention-job.ts
//
// 새벽 3시(KST)에 시계가 부르는 자동 파기. (사용자 결정 2026-09-07 —
// "자동으로 하는 게 좋아 보여. 그러나 의뢰 내역은 지워지면 안 된다")
//
// ★★ **주문(의뢰 내역)은 절대 안 지웁니다.** 여기서 지우는 것은 셋뿐 —
//   ① 끝난 주문에 붙은 파일(저장소 덩어리 + order_files 줄),
//   ② 지웠다고 표시만 해 둔 파일, ③ 오래된 열람 기록.
//   orders 표는 어느 갈래에서도 건드리지 않습니다 — 손으로 누르던
//   파기(actions/retention)와 같은 dueQuery 를 그대로 씁니다.
//
// ★ 기간은 관리자가 정한 값(retention_settings)만 씁니다. 안 정한 항목은
//   안 지웁니다 — 손 파기와 같은 규칙.
// ★ 한 번에 다 못 지우면 이어서 지웁니다(200개씩, 한 밤에 최대 20번).
//   저장소 삭제가 느려 한 요청 안에서 끝내기 어렵고, 남으면 내일 새벽에
//   또 옵니다.
// ★ 기록(retention_runs)은 ran_by 가 비어 있으면 '시계가 했다' 입니다.
// =========================================================

import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { dueQuery } from '@/server/repositories/retention';
import { purgeOrderFiles } from '@/server/repositories/file-purge';
import { cutoffFor, RETENTION_TARGETS, PURGE_BATCH, type RetentionTarget } from '@/server/domain/retention';

/** 한 밤에 도는 묶음 수의 상한 — 무한히 돌지 않게 */
const MAX_BATCHES = 20;

export interface RetentionJobResult {
  orgs: number;
  removed: Record<RetentionTarget, number>;
  /** 상한에 걸려 내일로 넘긴 항목 */
  leftover: RetentionTarget[];
  /** 못 지운 까닭 — 비어 있어야 정상. 시계(pg_cron)가 받은 답에 남습니다 (2026-12-07) */
  errors: string[];
}

/** 처리방침 제3조의 고정 보유기간 — 문의·알림 기록 30일 (domain/privacy FIXED_KEEP 과 같은 숫자, 사용자 결정 2026-09-08) */
const FIXED_KEEP_DAYS = 30;
/** 가입 신청서 — 승인 30일 · 반려 1년 (사용자 결정 2026-09-14, FIXED_KEEP 과 같은 숫자) */
const SIGNUP_APPROVED_KEEP_DAYS = 30;
const SIGNUP_REJECTED_KEEP_DAYS = 365;

export async function runRetentionJob(now: Date = new Date()): Promise<RetentionJobResult> {
  const admin = createAdminClient();

  /*
    ★ 수가표 문의(처리 완료 뒤)·알림톡 발송 기록은 관리자 설정이 아니라
      처리방침에 적은 고정값 30일로 지웁니다 (2026-09-08). 문의는 치과가
      회원이 아니어서 다른 어떤 표에도 안 묶여 있고, 발송 기록은 번호와
      환자 이름이 들어 있어 오래 둘 이유가 없습니다.
  */
  const fixedCutoff = new Date(now.getTime() - FIXED_KEEP_DAYS * 86400_000).toISOString();
  await admin.from('contact_requests').delete().eq('status', 'done').lt('handled_at', fixedCutoff);
  await admin.from('alimtalk_queue').delete().lt('created_at', fixedCutoff);

  /*
    ★ 가입 신청서 (2026-09-14). 승인한 건은 계정이 이미 만들어졌으므로 30일,
      반려한 건은 재신청 때 앞선 사유를 보기 위해 1년. **기다리는 건(pending)은
      건드리지 않습니다** — 아직 처리 전입니다.
    ★ 계정(auth.users)·조직은 그대로입니다. 지우는 것은 신청서 줄뿐입니다.
  */
  const signupCut = (days: number) => new Date(now.getTime() - days * 86400_000).toISOString();
  await admin
    .from('signup_requests')
    .delete()
    .eq('status', 'approved')
    .lt('reviewed_at', signupCut(SIGNUP_APPROVED_KEEP_DAYS));
  await admin
    .from('signup_requests')
    .delete()
    .eq('status', 'rejected')
    .lt('reviewed_at', signupCut(SIGNUP_REJECTED_KEEP_DAYS));
  const result: RetentionJobResult = {
    orgs: 0,
    removed: { soft_deleted: 0, audit_log: 0, order_file: 0 },
    leftover: [],
    errors: [],
  };

  // 파기는 디자인센터의 일입니다 — 설정도 센터 줄에만 있습니다
  const { data: settings } = await admin
    .from('retention_settings')
    .select('org_id, target, keep_days');

  type Setting = { org_id: string; target: RetentionTarget; keep_days: number | null };
  const rows = (settings ?? []) as Setting[];
  result.orgs = new Set(rows.map((r) => r.org_id)).size;

  for (const target of RETENTION_TARGETS) {
    for (const setting of rows.filter((r) => r.target === target)) {
      const cutoff = cutoffFor(setting.keep_days, now);
      if (!cutoff) continue;
      const iso = cutoff.toISOString();

      let batches = 0;
      while (batches < MAX_BATCHES) {
        batches += 1;

        // ★ dueQuery 는 사용자 세션용 타입으로 선언돼 있지만 같은 supabase-js 클라이언트입니다
        const { data, error } = await dueQuery(
          admin as unknown as Parameters<typeof dueQuery>[0],
          target,
          iso,
          setting.org_id,
          { limit: PURGE_BATCH },
        );
        if (error) {
          console.error('[retention-job] 찾지 못했습니다', target, error.message);
          break;
        }

        const due = (data ?? []) as { id: string; storage_path?: string }[];
        if (due.length === 0) break;

        let removed = 0;
        if (target === 'audit_log') {
          const { data: gone } = await admin
            .from('audit_logs')
            .delete()
            .in('id', due.map((r) => r.id))
            .select('id');
          removed = gone?.length ?? 0;
        } else {
          // ★ 표를 먼저, 저장소를 나중에 · 첨부만 있는 대화 말을 먼저 적어 둠 (2026-12-07, file-purge 의 주석)
          const purged = await purgeOrderFiles(admin, due);
          if (!purged.ok) {
            // ★★ 전에는 여기서 **아무 말 없이 0건**이었습니다. 이제 까닭을 답에 싣고 기록에 남깁니다
            console.error('[retention-job] 파일을 못 지웠습니다', target, purged.error);
            result.errors.push(`${target}: ${purged.error}`);
            break;
          }
          if (purged.storageError) result.errors.push(`${target}: 저장소 — ${purged.storageError}`);
          removed = purged.removed;
        }

        result.removed[target] += removed;

        await admin.from('retention_runs').insert({
          org_id: setting.org_id,
          target,
          keep_days: setting.keep_days,
          cutoff: iso,
          removed,
          ran_by: null,
        });

        if (removed === 0) break; // 지워지지 않는 줄이 남아 있으면 헛돌지 않게
        if (due.length < PURGE_BATCH) break;
      }

      if (batches >= MAX_BATCHES) result.leftover.push(target);
    }
  }

  return result;
}
