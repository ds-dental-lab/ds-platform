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

export async function runAlimtalkQueue(): Promise<AlimtalkRun> {
  const result: AlimtalkRun = { configured: aligoConfigured(), sent: 0, failed: 0, skipped: 0, retry: 0, raced: 0 };
  if (!result.configured) return result;

  const admin = createAdminClient();
  const { data } = await admin
    .from('alimtalk_queue')
    .select('id, event, phone, title, vars, attempts')
    .eq('status', 'pending')
    .order('created_at')
    .limit(BATCH);

  for (const row of (data ?? []) as Row[]) {
    const rendered = renderTemplate(row.event, row.vars);
    if (!rendered.ok) {
      await admin.from('alimtalk_queue').update({ status: 'skipped', error: rendered.reason }).eq('id', row.id);
      result.skipped += 1;
      continue;
    }

    /*
      ★★ 보내기 전에 **이 줄을 먼저 집습니다** (2026-12-01).
        한 통이 카톡과 문자로 둘 다 왔습니다 — 알리고에 같은 글이 두 번 들어가, 뒤의 것이
        '메시지본문 중복 차단' 으로 실패하고 대체 문자가 나갔습니다. 대기열에는 한 줄,
        시도 1번뿐이었습니다. 이 작업이 겹쳐 불리면(부르는 쪽이 끊긴 연결에 다시 보낼 때)
        두 실행이 같은 pending 줄을 읽고 **둘 다** 보냅니다 — 읽기와 보내기 사이에 잠금이 없었습니다.
      ★ attempts 를 '읽은 값 그대로일 때만' 올립니다. 둘이 겹쳐도 한 쪽만 1줄을 고치고,
        진 쪽은 0줄이라 안 보냅니다. 진 횟수는 raced 로 답에 실려 겹침이 실제로 있었는지 보입니다.
    */
    const attempts = row.attempts + 1;
    const { data: claimed, error: claimError } = await admin
      .from('alimtalk_queue')
      .update({ attempts })
      .eq('id', row.id)
      .eq('status', 'pending')
      .eq('attempts', row.attempts)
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
      .update({ status: giveUp ? 'failed' : 'pending', template_code: rendered.code, attempts, error: sent.reason })
      .eq('id', row.id);
    if (giveUp) result.failed += 1;
    else result.retry += 1;
  }

  return result;
}
