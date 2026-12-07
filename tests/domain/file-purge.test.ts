// 보관기간 파기가 첨부만 있는 대화 말에 막히던 것 (2026-12-07)
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { ATTACHMENT_GONE_NOTE } from '@/server/repositories/file-purge';

const purge = fs.readFileSync('src/server/repositories/file-purge.ts', 'utf8');
const job = fs.readFileSync('src/server/repositories/retention-job.ts', 'utf8');
const action = fs.readFileSync('src/server/actions/retention.ts', 'utf8');

describe('파일 파기', () => {
  it('★ 첨부만 있던 말에 남기는 글이 대화 제약(1~200자)을 지킵니다', () => {
    expect(ATTACHMENT_GONE_NOTE.trim().length).toBeGreaterThan(0);
    expect(ATTACHMENT_GONE_NOTE.length).toBeLessThanOrEqual(200);
  });

  it('★ 지우기 전에 그 말부터 적어 둡니다', () => {
    const body = purge.slice(purge.indexOf('export async function purgeOrderFiles'));
    expect(body.indexOf('noteAttachmentOnlyMessages(')).toBeLessThan(body.indexOf(".from('order_files').delete()"));
  });

  it('★ 표를 먼저, 저장소를 나중에 — 줄은 남고 파일만 사라지는 일이 없게', () => {
    const body = purge.slice(purge.indexOf('export async function purgeOrderFiles'));
    expect(body.indexOf(".from('order_files').delete()")).toBeLessThan(body.indexOf('.storage.from(BUCKET).remove('));
  });

  it('새벽 자동 파기와 관리자 단추가 같은 길을 지납니다', () => {
    expect(job).toContain('purgeOrderFiles(');
    expect(action).toContain('purgeOrderFiles(');
    expect(job).not.toContain(".from('order_files')\n            .delete()");
  });

  it('★ 새벽 자동 파기가 못 지우면 조용히 넘어가지 않고 까닭을 답에 싣습니다', () => {
    expect(job).toContain('result.errors.push(');
  });
});
