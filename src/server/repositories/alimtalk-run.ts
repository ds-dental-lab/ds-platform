// =========================================================
// 놓을 위치: src/server/repositories/alimtalk-run.ts
//
// 알림톡 대기열을 비웁니다 — 1분마다 시계가 부릅니다. (2026-09-08)
//
// ★ 한 번에 50줄. 카카오·알리고 응답이 한 통에 수백 ms 라 그 이상은
//   한 요청 안에서 끝내기 어렵습니다. 남으면 1분 뒤 이어서.
// ★ 옛 줄(vars 없음)은 skipped — 보낼 글을 못 만듭니다.
// ★ 영구 실패(템플릿 불일치·검수 중·번호 이상)는 failed 로 끝내고,
//   잠깐 실패(잔액·연결)는 pending 으로 두고 attempts 만 올립니다. 다섯
//   번 넘게 실패하면 failed.
// ★ 열쇠가 없으면 아무것도 안 건드립니다 — 줄이 그대로 남아 있다가
//   열쇠가 들어오면 그때 나갑니다.
// =========================================================

import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { renderTemplate, type TemplateVars } from '@/server/domain/alimtalk/template';
import type { AlimtalkEvent } from '@/server/domain/alimtalk';
import { aligoConfigured, sendAligo } from '@/server/alimtalk/aligo';

const BATCH = 50;
const MAX_ATTEMPTS = 5;

export interface AlimtalkRun {
  configured: boolean;
  sent: number;
  failed: number;
  skipped: number;
  retry: number;
  /** 다른 실행이 먼저 집어 가서 안 보낸 줄 — 0 이 아니면 이 작업이 겹쳐 불린 것입니다 */
  raced: number;
}

interface Row {
  id: string;
  event: AlimtalkEvent;
  phone: string;
  title: string;
  vars: TemplateVars | null;
  attempts: number;
}

/** 집은 채로 멈춘 줄을 실패로 내리는 한도 */
const STUCK_MS = 10 * 60 * 1000;

/**
 * 집힌 채(sent_at 이 찍힌 pending) 10분 넘게 남은 줄을 실패로 내립니다.
 * ★ 다시 보내지 않습니다 — 보냈는지 알 수 없는 줄을 또 보내면 두 번 갑니다.
 */
async function sweepStuck(admin: ReturnType<typeof createAdminClient>): Promise<void> {
  const { error } = await admin
    .from('alimtalk_queue')
    .update({ status: 'failed', error: '보내는 중에 멈췄습니다 — 보냈는지 알 수 없어 다시 보내지 않았습니다' })
    .eq('status', 'pending')
    .not('sent_at', 'is', null)
    .lt('sent_at', new Date(Date.now() - STUCK_MS).toISOString());
  if (error) console.error('[alimtalk] 멈춘 줄을 정리하지 못했습니다', error.message);
}

export async function runAlimtalkQueue(): Promise<AlimtalkRun> {
  const result: AlimtalkRun = { configured: aligoConfigured(), sent: 0, failed: 0, skipped: 0, retry: 0, raced: 0 };
  if (!result.configured) return result;

  const admin = createAdminClient();
  const { data } = await admin
    .from('alimtalk_queue')
    .select('id, event, phone, title, vars, attempts')
    .eq('status', 'pending')
    // ★ 다른 실행이 집어 간 줄(sent_at 이 찍힌 pending)은 읽지도 않습니다 (2026-12-02)
    .is('sent_at', null)
    .order('created_at')
    .limit(BATCH);

  await sweepStuck(admin);

  for (const row of (data ?? []) as Row[]) {
    const rendered = renderTemplate(row.event, row.vars);
    if (!rendered.ok) {
      await admin.from('alimtalk_queue').update({ status: 'skipped', error: rendered.reason }).eq('id', row.id);
      result.skipped += 1;
      continue;
    }

    /*
      ★★ 보내기 전에 **이 줄을 먼저 집습니다.**
        이 작업은 한 번의 시계에 **두 번 불리는 일이 있습니다** — 2026-12-02 주문 접수 한 통이 두 번
        울렸고, 대기열에는 한 줄인데 attempts 가 2 였습니다(두 실행이 각각 한 번씩 보냈다는 증거).
      ★ 첫 잠금(2026-12-01)은 틀렸습니다. attempts 를 '읽은 값 그대로일 때만' 올리게 했는데, 둘째 실행이
        **첫째가 집은 뒤에** 줄을 읽으면 그 값이 곧 '읽은 값' 이라 또 통과했습니다. 첫째가 '보냄' 으로
        고치기 전까지의 1~2초가 그대로 열려 있었습니다.
      ★ 이제는 **sent_at 이 비어 있을 때만** 지금 시각을 찍으며 집습니다. 한 번 찍힌 줄은 누가 언제
        읽든 다시 못 집습니다. 못 보냈으면(다시 해 볼 실패) sent_at 을 비워 다음 차례에 다시 집히게 합니다.
      ★ 집은 채로 실행이 죽으면 sent_at 이 찍힌 pending 으로 남습니다 — 보냈는지 알 수 없으므로
        **다시 보내지 않고** 10분 뒤 실패로 내립니다(아래 sweepStuck). 두 번 가는 것보다 낫습니다.
    */
    const attempts = row.attempts + 1;
    const { data: claimed, error: claimError } = await admin
      .from('alimtalk_queue')
      .update({ attempts, sent_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .is('sent_at', null)
      .select('id');
    if (claimError) {
      console.error('[alimtalk] 줄을 집지 못해 이번에는 안 보냅니다', row.id, claimError.message);
      result.retry += 1;
      continue;
    }
    if (!claimed || claimed.length !== 1) {
      result.raced += 1;
      continue;
    }

    const sent = await sendAligo({
      phone: row.phone,
      templateCode: rendered.code,
      title: row.title,
      message: rendered.message,
      button: rendered.button,
    });

    if (sent.ok) {
      await admin
        .from('alimtalk_queue')
        .update({ status: 'sent', sent_at: new Date().toISOString(), template_code: rendered.code, attempts, error: null })
        .eq('id', row.id);
      result.sent += 1;
      continue;
    }

    const giveUp = sent.permanent || attempts >= MAX_ATTEMPTS;
    await admin
      .from('alimtalk_queue')
      // ★ 다시 해 볼 실패면 집은 표시(sent_at)를 풀어 다음 차례에 다시 집히게 합니다
      .update({ status: giveUp ? 'failed' : 'pending', sent_at: null, template_code: rendered.code, attempts, error: sent.reason })
      .eq('id', row.id);
    if (giveUp) result.failed += 1;
    else result.retry += 1;
  }

  return result;
}
