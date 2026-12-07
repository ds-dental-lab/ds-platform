// =========================================================
// 놓을 위치: src/server/repositories/file-purge.ts
//
// 주문 파일을 **진짜로** 지우는 한 길 — 보관기간 파기(새벽 자동·관리자 단추)가 같이 씁니다 (2026-12-07).
//
// ★★ 왜 — 대화창에 사진만 올린 말(글 없이 첨부만)이 있으면 그 파일을 지울 수 없었습니다.
//   파일 줄을 지우면 말의 file_id 가 비는데(ON DELETE SET NULL), 말에는 "첨부도 글도 없으면 안 된다"
//   는 제약(order_messages_body_check)이 있어 지우기 전체가 거절됐습니다. 관리자 화면에는
//   "지우지 못했습니다: … order_messages_body_check" 가 떴고, **새벽 자동 파기는 아무 말 없이 0건**으로
//   끝났습니다(2026-12-07 발견 — 11월 6일에 지운 사진 한 장이 한 달째 막고 있었음).
// ★ 그래서 지우기 **전에** 그런 말에 "첨부 파일을 지웠습니다" 를 적어 둡니다. 대화 기록은 남고
//   (언제 무엇을 보냈는지), 제약도 지켜집니다.
//
// ★★ 순서를 바꿨습니다 — **표를 먼저, 저장소를 나중에.** 전에는 저장소를 먼저 비웠는데, 그 뒤에 표 지우기가
//   거절되면 **줄은 남고 덩어리는 없는** 상태가 됐습니다(위 사진이 그랬습니다). 경로는 이미 손에 들고 있어
//   표를 먼저 지워도 잃지 않습니다. 저장소 지우기가 실패하면 주인 없는 덩어리가 남을 뿐 — 비용만 듭니다.
// ★ 관리자 열쇠로만 부릅니다. 부르는 쪽이 기간·조직·권한을 이미 확인했습니다.
// =========================================================

import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';

const BUCKET = 'order-files';

/** 첨부만 있던 말에 남기는 글 — 200자 제약 안 */
export const ATTACHMENT_GONE_NOTE = '첨부 파일을 지웠습니다';

type Admin = ReturnType<typeof createAdminClient>;

export type PurgeFilesResult = { ok: true; removed: number; storageError?: string } | { ok: false; error: string };

/**
 * 파일 줄들에 붙은 **첨부만 있는 말**에 글을 적어 둡니다. 지우기 전에 부릅니다.
 * 돌려주는 것: 실패하면 그 까닭, 아니면 null
 */
export async function noteAttachmentOnlyMessages(admin: Admin, fileIds: string[]): Promise<string | null> {
  if (fileIds.length === 0) return null;
  const { data, error } = await admin.from('order_messages').select('id, body').in('file_id', fileIds);
  if (error) return `대화의 첨부를 확인하지 못했습니다: ${error.message}`;
  const bare = ((data ?? []) as { id: string; body: string | null }[])
    .filter((m) => !(m.body ?? '').trim())
    .map((m) => m.id);
  if (bare.length === 0) return null;
  const { error: upError } = await admin.from('order_messages').update({ body: ATTACHMENT_GONE_NOTE }).in('id', bare);
  return upError ? `대화의 첨부 표시를 남기지 못했습니다: ${upError.message}` : null;
}

/** 파일 줄을 지우고, 지워진 줄의 저장소 덩어리를 비웁니다 */
export async function purgeOrderFiles(admin: Admin, rows: { id: string; storage_path?: string | null }[]): Promise<PurgeFilesResult> {
  if (rows.length === 0) return { ok: true, removed: 0 };
  const ids = rows.map((r) => r.id);

  const noteError = await noteAttachmentOnlyMessages(admin, ids);
  if (noteError) return { ok: false, error: noteError };

  const { data: gone, error } = await admin.from('order_files').delete().in('id', ids).select('id, storage_path');
  if (error) return { ok: false, error: error.message };

  const goneRows = (gone ?? []) as { id: string; storage_path: string | null }[];
  const paths = goneRows.map((r) => r.storage_path).filter((p): p is string => !!p);
  let storageError: string | undefined;
  if (paths.length > 0) {
    const { error: stError } = await admin.storage.from(BUCKET).remove(paths);
    if (stError) {
      storageError = stError.message;
      console.error('[file-purge] 저장소의 덩어리를 못 지웠습니다 (줄은 지움)', paths.length, stError.message);
    }
  }
  return { ok: true, removed: goneRows.length, storageError };
}
