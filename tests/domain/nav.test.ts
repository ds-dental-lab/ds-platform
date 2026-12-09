// =========================================================
// 놓을 위치: tests/domain/nav.test.ts
// 기준: 사용자 결정 2026-08-12 — 섹터마다 감추는 메뉴가 다름
//
// ★ 이 파일은 **사용자가 준 목록을 그대로 못 박습니다.**
//   한 번 어긋난 적이 있습니다 — '금액이냐 아니냐' 로 한 번에 잘랐다가
//   치과·기공소의 정산까지 닫혔고, 그걸 잡아 준 것은 테스트가 아니라
//   사용자였습니다. 다시 그러지 않게 여기 적어 둡니다.
// =========================================================

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { NAV, visibleNav, hiddenHrefs } from '@/server/domain/nav';
import type { Sector } from '@/server/domain/order-status';

const labels = (sector: Sector, isManager: boolean) =>
  visibleNav(sector, isManager).map((i) => i.label);

describe('관리자는 다 봅니다', () => {
  it('감추는 것 없이 그대로', () => {
    for (const sector of ['clinic', 'design_center', 'lab'] as const) {
      // ★ 기능을 켠 조직 기준입니다 (needs 가 붙은 메뉴는 아래에서 따로 봅니다)
      expect(visibleNav(sector, true, { scanner: true }).map((i) => i.label)).toEqual(
        NAV[sector].map((i) => i.label),
      );
    }
  });
});

/*
  ★★ 안 쓰는 기능의 메뉴는 **아예 없습니다** (사용자 지적 2026-10-02 —
    "들어온 스캔 이거 있어야 해?"). 구강스캐너를 연결 안 한 치과에는
    평생 빈 화면이고, 빈 메뉴가 섞이면 메뉴 전체가 덜 읽힙니다.
*/
/*
  ★★ 이름에 '접수' 를 쓰지 않습니다 (사용자 결정 2026-10-06).
    덴플로우에서 접수는 **주문 상태** 이름입니다(접수→제작→배송→완료).
    스캔에도 접수를 쓰면 전화로 "접수됐어요?" 물을 때 서로 다른 것을 말하게 됩니다.
*/
describe('스캐너를 연결한 치과에만 주문서 대기', () => {
  it("★ 메뉴 이름에 '접수' 를 안 씁니다", () => {
    for (const sector of ['clinic', 'design_center', 'lab'] as const) {
      for (const item of NAV[sector]) {
        expect(item.label).not.toContain('접수');
      }
    }
  });

  it('연결 안 했으면 없습니다 — 관리자도', () => {
    expect(labels('clinic', true)).not.toContain('주문서 대기');
    expect(labels('clinic', false)).not.toContain('주문서 대기');
  });

  it('연결했으면 주문목록 바로 아래', () => {
    const shown = visibleNav('clinic', false, { scanner: true }).map((i) => i.label);
    expect(shown).toContain('주문서 대기');
    expect(shown[shown.indexOf('주문서 대기') - 1]).toBe('주문목록');
  });
});

describe('사용자에게 보이는 메뉴 — 사용자가 준 목록 그대로', () => {
  // *"치과 사용자 ... 사용자 탭도 블라인드, 나머지는 완전 똑같이"*
  it('★ 치과 사용자는 사용자탭만 빠집니다 — 정산은 그대로 봅니다', () => {
    expect(labels('clinic', false)).toEqual([
      'HOME',
      '주문등록',
      '주문목록',
      '배송조회',
      '정산',
      '게시판',
    ]);
  });

  // *"기공소 사용자 ... 사용자 탭도 블라인드"*
  it('★ 기공소 사용자도 정산은 그대로 봅니다', () => {
    expect(labels('lab', false)).toEqual([
      'HOME',
      '주문목록',
      '배송조회',
      // ★ 크라운 찾기는 작업대 종이라 사용자도 봅니다 (2026-09-28)
      '크라운 찾기',
      '정산',
      '게시판',
    ]);
  });

  // *"사용자 탭, 정산관리탭, 제품탭, 휴일탭, 임플란트탭, 통계탭 블라인드처리"*
  it('★ 디자인센터 사용자는 만드는 일만 봅니다', () => {
    expect(labels('design_center', false)).toEqual([
      'HOME',
      '주문등록',
      '주문목록',
      '배송조회',
      // ★ 크라운 찾기는 **작업대에서 쓰는 종이**라 사용자도 봅니다 (2026-09-28)
      '크라운 찾기',
      '게시판',
    ]);
  });

  it('주문·배송·게시판은 세 섹터 모두 사용자에게 열려 있습니다', () => {
    for (const sector of ['clinic', 'design_center', 'lab'] as const) {
      expect(labels(sector, false)).toContain('주문목록');
      expect(labels(sector, false)).toContain('배송조회');
      expect(labels(sector, false)).toContain('게시판');
    }
  });
});

// =========================================================
// ★ 메뉴를 숨기는 것과 못 들어가는 것은 다릅니다.
//   주소를 바로 치면 열립니다. 실제로 임플란트 화면이 그랬습니다 —
//   메뉴만 감추고 문은 안 달아서 주소로는 들어갔습니다.
//   이 테스트가 그걸 지킵니다.
// =========================================================

describe('★ 감춘 메뉴에는 문이 달려 있어야 합니다', () => {
  const ROOT = path.join(process.cwd(), 'src', 'app');

  /** '/design/holidays' → 그 화면 파일의 내용 */
  function pageSource(href: string): string | null {
    // '/design/...' 은 app 폴더에서 'design/...' 입니다
    const file = path.join(ROOT, href.replace(/^\//, ''), 'page.tsx');

    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  }

  for (const sector of ['clinic', 'design_center', 'lab'] as const) {
    for (const href of hiddenHrefs(sector)) {
      it(`${href} — 화면이 있고 requireManagerSector 를 부릅니다`, () => {
        const source = pageSource(href);

        expect(source, `${href} 에 page.tsx 가 없습니다`).not.toBeNull();
        expect(
          source!.includes('requireManagerSector'),
          `${href} 는 메뉴에서 감췄는데 화면에 문이 없습니다 — 주소를 치면 열립니다`,
        ).toBe(true);
      });
    }
  }

  // 개수만 세면 하나 늘고 하나 줄어도 통과합니다. 목록을 그대로 적습니다
  it('감춘 주소 목록', () => {
    expect(hiddenHrefs('clinic')).toEqual(['/clinic/users']);
    expect(hiddenHrefs('lab')).toEqual(['/lab/users', '/lab/products']);
    expect(hiddenHrefs('design_center')).toEqual([
      '/design/pickups',
      '/design/billing',
      '/design/users',
      '/design/signups',
      '/design/contacts',
      '/design/products',
      '/design/holidays',
      '/design/implants',
      '/design/fit-values',
      '/design/stats',
      '/design/flowtemp',
      '/design/devices',
    ]);
  });
});

describe('FlowTemp 메뉴 — 기기 상태는 그 안의 탭 (사용자 2026-12-02)', () => {
  it('왼쪽 메뉴에 기기 상태 줄이 따로 없습니다', () => {
    expect(NAV.design_center.map((i) => i.label)).not.toContain('기기 상태');
    expect(NAV.design_center.map((i) => i.label)).toContain('FlowTemp');
  });

  it('★ 기기 주소는 FlowTemp 메뉴에 묶여 있고, 문 검사 목록에도 그대로 있습니다', () => {
    const item = NAV.design_center.find((i) => i.label === 'FlowTemp');
    expect(item?.also).toEqual(['/design/devices']);
    expect(hiddenHrefs('design_center')).toContain('/design/devices');
  });

  it('★ 이미 나간 알림이 가리키는 주소가 살아 있습니다', () => {
    expect(fs.existsSync(path.join(process.cwd(), 'src', 'app', 'design', 'devices', 'page.tsx'))).toBe(true);
  });
});

describe('센터 주문목록 메뉴 — 접수 필터가 켜진 채 열림 (사용자 2026-10-20)', () => {
  it('주소에 status=received 가 붙어 있다', () => {
    const item = NAV.design_center.find((i) => i.label === '주문목록');
    expect(item?.href).toBe('/design/orders?status=received');
  });
  it('치과·기공소 주문목록은 그대로', () => {
    expect(NAV.clinic.find((i) => i.label === '주문목록')?.href).toBe('/clinic/orders');
  });
});
