// 알림톡 한 통이 두 번 가지 않게 — 줄을 집는 방식 (2026-12-02)
//
// 발송 작업은 한 번의 시계에 두 번 불리는 일이 있습니다. 운영에서 한 줄의 attempts 가 2 였습니다.
// 첫 잠금(attempts 가 읽은 값 그대로일 때만)은 둘째 실행이 늦게 읽으면 또 통과했습니다.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

const src = fs.readFileSync('src/server/repositories/alimtalk-run.ts', 'utf8');
const claim = src.slice(src.indexOf('const { data: claimed'), src.indexOf('if (claimError)'));

describe('알림톡 줄 집기', () => {
  it('★ sent_at 이 비어 있을 때만, sent_at 을 찍으며 집습니다', () => {
    expect(claim).toContain(".is('sent_at', null)");
    expect(claim).toMatch(/update\(\{[^}]*sent_at:/);
    expect(claim).toContain(".eq('status', 'pending')");
  });

  it('★ attempts 값으로 가리지 않습니다 — 늦게 읽은 실행이 또 통과하던 방식', () => {
    expect(claim).not.toContain(".eq('attempts'");
  });

  it('읽을 때부터 집힌 줄은 뺍니다', () => {
    const read = src.slice(src.indexOf(".select('id, event, phone, title, vars, attempts')"), src.indexOf('.limit(BATCH)'));
    expect(read).toContain(".is('sent_at', null)");
  });

  it('다시 해 볼 실패면 집은 표시를 풉니다', () => {
    expect(src).toMatch(/status: giveUp \? 'failed' : 'pending', sent_at: null/);
  });

  it('집힌 채 멈춘 줄은 다시 보내지 않고 실패로 내립니다', () => {
    expect(src).toContain('보냈는지 알 수 없어 다시 보내지 않았습니다');
  });
});
