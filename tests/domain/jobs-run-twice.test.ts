// 시계가 부르는 일이 한 번에 두 번 불려도 결과가 같게 (2026-12-07)
// 알림톡(12-02)·파기(12-07) 에서 실제로 두 번 불린 것을 확인했습니다.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

const read = (p: string) => fs.readFileSync(p, 'utf8');

describe('두 번 불려도', () => {
  it('★ 자동 완료는 실제로 바뀐 주문만 세고 이력을 남깁니다', () => {
    const src = read('src/server/repositories/auto-complete.ts');
    const upd = src.slice(src.indexOf(".update({ status: 'completed'"), src.indexOf("from('order_status_history')"));
    expect(upd).toContain(".eq('status', row.status)");
    expect(upd).toContain(".select('id')");
    expect(upd).toMatch(/changed\.length === 0\) continue/);
  });

  it('★ 아침 도착 안내는 DB 가 한 사람·하루 한 통으로 막습니다', () => {
    const sql = read('supabase/migrations/20261207120000_arrival_notice_once.sql');
    expect(sql).toMatch(/create unique index[\s\S]*arrival_notice/);
  });

  it('그 거절은 오류가 아니라 이미 쌓인 것으로 넘깁니다', () => {
    expect(read('src/server/events/alimtalk.ts')).toContain("insertError?.code === '23505'");
  });

  it('파기는 실제로 지운 줄만 세고, 지운 줄의 파일만 비웁니다', () => {
    const src = read('src/server/repositories/file-purge.ts');
    expect(src).toContain(".select('id, storage_path')");
    expect(src).toContain('goneRows.map((r) => r.storage_path)');
  });
});
