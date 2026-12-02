// =========================================================
// 놓을 위치: src/app/api/device/heartbeat/route.ts
//
// 기기가 1분마다 "살아 있습니다 + 지금 상태" 를 알리는 곳 (2026-10-16).
//   { version, status: {…}, events: [{ level, message }] }
//
// ★ 받은 것은 정한 칸만 거릅니다(domain/device-health). 환자 정보를 싣지 않습니다.
// ★ 살아났으면 꺼짐 알림 표시(offline_alerted_at)를 비웁니다 — 다음에 또 꺼지면 다시 알립니다.
// =========================================================

import { createAdminClient } from '@/lib/supabase/admin';
import { deviceFromRequest } from '@/server/repositories/device-link';
import { cleanVersion } from '@/server/domain/agent';
import {
  dentbirdBlocked,
  dentbirdClosed,
  justClosed,
  creditsLow,
  justCreditsLow,
  dentbirdLoggedOut,
  justBlocked,
  justLoggedOut,
  sanitizeEvents,
  sanitizeStatus,
  type DeviceStatus,
} from '@/server/domain/device-health';
import {
  publishCreditsLow,
  publishDentbirdBlocked,
  publishDentbirdClosed,
  publishDentbirdLoggedOut,
} from '@/server/events/auto-print';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await deviceFromRequest(request);
  if (!auth.ok) return auth.refusal;
  const device = auth.device;

  const body = (await request.json().catch(() => ({}))) as {
    version?: unknown;
    status?: unknown;
    events?: unknown;
  };

  const now = new Date().toISOString();
  const events = sanitizeEvents(body.events);
  const lastError = [...events].reverse().find((e) => e.level === 'error');

  const patch: Record<string, unknown> = {
    heartbeat_at: now,
    last_seen_at: now,
    status: sanitizeStatus(body.status),
    offline_alerted_at: null,
  };
  const version = cleanVersion(body.version);
  if (version) patch.agent_version = version;
  if (lastError) {
    patch.last_error = lastError.message;
    patch.last_error_at = now;
  }

  const admin = createAdminClient();

  // ★ 덴트버드 로그인이 **처음** 풀린 보고면 센터에 알립니다 (2026-10-23). 앞 상태는 바꾸기 전에 읽습니다
  const next = patch.status as DeviceStatus;
  // ★ 크롬에 **처음** 못 붙게 된 보고도 같습니다 (2026-11-11)
  let loggedOut = false;
  let blocked = false;
  // ★ 전용 창이 꺼진 채로 굳은 **첫** 보고도 같습니다 (2026-11-26)
  let closed = false;
  // ★ 남은 내보내기 횟수가 **처음** 모자라진 보고도 같습니다 (2026-12-02)
  let low = false;
  if (dentbirdLoggedOut(next) || dentbirdBlocked(next) || dentbirdClosed(next) || creditsLow(next)) {
    const { data: before } = await admin.from('clinic_devices').select('status').eq('id', device.id).maybeSingle();
    const prev = (before as { status: DeviceStatus | null } | null)?.status;
    loggedOut = justLoggedOut(prev, next);
    blocked = justBlocked(prev, next);
    closed = justClosed(prev, next);
    low = justCreditsLow(prev, next);
  }

  const { error } = await admin.from('clinic_devices').update(patch).eq('id', device.id);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });

  if (events.length) {
    await admin
      .from('device_events')
      .insert(events.map((e) => ({ device_id: device.id, level: e.level, message: e.message })));
  }

  if (loggedOut) await publishDentbirdLoggedOut(device.clinicOrgId, device.name, next.dentbird ?? '');
  if (blocked) await publishDentbirdBlocked(device.clinicOrgId, device.name, next.dentbird ?? '');
  if (closed) await publishDentbirdClosed(device.clinicOrgId, device.name);
  if (low) await publishCreditsLow(device.clinicOrgId, device.name, next.credits ?? 0);

  return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}
