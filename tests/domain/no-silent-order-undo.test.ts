// 주문 줄을 사용자 열쇠로 지우려는 코드가 다시 생기지 않게 (2026-11-30)
//
// orders 에는 지우기 정책이 없어 사용자 열쇠의 delete 는 0줄을 지우고 조용합니다.
// 만들다 실패한 주문을 무를 때는 services/order-shell 의 dropOrderShell 만 씁니다.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(full);
  }
  return out;
}

describe('주문 줄 지우기', () => {
  it("from('orders').delete() 는 order-shell 한 곳에만 있습니다", () => {
    const hits = walk('src')
      .filter((f) => !f.split(path.sep).join('/').endsWith('services/order-shell.ts'))
      .filter((f) => new RegExp('from\\(\\s*.orders.\\s*\\)\\s*\\.delete\\(').test(fs.readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('order-shell 은 지운 줄 수를 봅니다', () => {
    const src = fs.readFileSync('src/server/services/order-shell.ts', 'utf8');
    expect(src).toMatch(/\.select\('id'\)/);
    expect(src).toMatch(/data\.length !== 1/);
  });
});
