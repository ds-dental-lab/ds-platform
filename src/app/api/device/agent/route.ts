// =========================================================
// 놓을 위치: src/app/api/device/agent/route.ts
//
// 에이전트가 "내 판이 최신인가" 물어보는 곳 (2026-10-06).
//   { "version": "1.0.0" }  →  { latest, note, url, outdated }
//
// ★ **저절로 받지 않습니다.** 알리기만 합니다 — 받는 것은 치과 사람이
//   누릅니다. 치과 PC 에서 프로그램이 저 혼자 바뀌면, 스캔이 안 올라가는
//   날 원인을 못 찾습니다.
//
// ★ 열쇠를 **안 가립니다.** 판 번호는 비밀이 아니고, 아직 연결하지 않은
//   PC 도 물어볼 수 있어야 합니다. 다만 열쇠를 함께 보내면 그 PC 가 어느
//   판인지 적어 둡니다 — 치과마다 어느 판인지 알 길이 그래야 생깁니다.
// =========================================================

import { createAdminClient } from '@/lib/supabase/admin';
import { deviceFromToken } from '@/server/repositories/device-link';
import { agentUpdate, cleanVersion } from '@/server/domain/agent';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: { version?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    /* 판 번호를 안 보내도 최신 판은 알려 줍니다 */
  }

  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null;
  /*
    ★ 그 기기가 붙어 있는 치과의 **지금 이름**을 같이 알려 줍니다 (2026-12-03).
      에이전트는 연결할 때 받은 치과 이름을 PC 에 적어 두고 그대로 보여 줍니다. 치과가 상호를 바꾸면
      (실제로 '치ㅣ' → '테스트치과') 에이전트 창에는 옛 이름이 계속 남았습니다. 동작에는 지장이 없지만
      "엉뚱한 치과에 붙었나" 로 읽힙니다. 판을 물을 때(켤 때·6시간마다) 이름도 함께 받아 고칩니다.
    ★ 기기를 못 알아보면 이름을 안 보냅니다 — 판 번호만 답하던 전과 같습니다.
  */
  let clinicName: string | null = null;
  if (token) {
    // ★ 기기 확인이 실패해도 판 번호는 답합니다 — 적어 두기만 건너뜁니다 (2026-11-19)
    const device = await deviceFromToken(token).catch(() => null);
    const version = cleanVersion(body.version);
    if (device && version) {
      await createAdminClient()
        .from('clinic_devices')
        .update({ agent_version: version, last_seen_at: new Date().toISOString() })
        .eq('id', device.id);
    }
    if (device) {
      const { data: org } = await createAdminClient()
        .from('organizations')
        .select('name')
        .eq('id', device.clinicOrgId)
        .maybeSingle();
      clinicName = (org as { name?: string } | null)?.name?.trim() || null;
    }
  }

  return Response.json({ ...agentUpdate(body.version), ...(clinicName ? { clinicName } : {}) }, {
    headers: { 'cache-control': 'no-store' },
  });
}
