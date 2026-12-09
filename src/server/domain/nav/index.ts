// =========================================================
// 놓을 위치: src/server/domain/nav/index.ts
//
// 사이드바에 무엇이 보이는가. (사용자 결정 2026-08-12)
//
// ★ 컴포넌트 안에 있던 것을 여기로 옮겼습니다.
//   "치과 사용자에게 정산이 보이는가" 는 **규칙**인데, 컴포넌트 안에
//   있으면 테스트가 못 닿습니다. 실제로 한 번 어긋났습니다 —
//   금액이냐 아니냐로 한 번에 잘랐다가 치과·기공소의 정산까지 닫혔고,
//   그걸 잡아 준 것은 테스트가 아니라 사용자였습니다.
//
// ★ 섹터마다 다릅니다. 한 줄로 못 자릅니다.
//   치과·기공소 사용자는 **정산까지 그대로 보고** 사용자탭만 빠집니다.
//   디자인센터 사용자(디자이너)는 만드는 일만 하므로 훨씬 좁습니다.
//
// ★ 그림(아이콘)은 여기 없습니다.
//   이름으로만 가리키고 실제 그림은 화면이 붙입니다. 규칙을 테스트하려고
//   React 를 끌어오면 그 테스트는 곧 안 돌게 됩니다.
// =========================================================

import type { Sector } from '../order-status';

export type NavIcon =
  | 'home'
  | 'new'
  | 'list'
  | 'delivery'
  | 'billing'
  | 'users'
  | 'product'
  | 'holiday'
  | 'implant'
  | 'approve'
  | 'board'
  | 'fit';

export interface NavItem {
  label: string;
  href?: string;
  icon: NavIcon;
  /** 아직 안 만든 화면 */
  soon?: string;
  /**
   * 사용자에게 안 보이는 메뉴인가.
   *
   * ★ 숨기는 것만으로는 부족합니다. 주소를 바로 치면 열립니다.
   *   여기 true 인 메뉴의 화면에는 requireManagerSector 가 있어야 하고,
   *   그것을 테스트가 지킵니다 (tests/domain/nav.test.ts).
   */
  staffHidden?: boolean;
  /**
   * 그 기능을 쓰는 곳에만 보이는 메뉴.
   *
   * ★ '주문서 대기' 는 구강스캐너를 연결한 치과에만 쓸모가 있습니다
   *   (사용자 지적 2026-10-02 — "이거 있어야 해?"). 스캐너가 없는 치과에는
   *   영영 빈 화면입니다. 빈 메뉴를 늘 띄우면 메뉴 전체가 덜 읽힙니다.
   */
  needs?: 'scanner';
  /**
   * 이 메뉴 안의 **다른 화면 주소** — 탭으로 묶인 화면들 (2026-12-02).
   *
   * ★ 그 주소에 있을 때도 이 메뉴가 켜져 보입니다. 안 그러면 탭을 넘긴 순간 왼쪽 메뉴의 불이 꺼집니다.
   * ★ staffHidden 이면 여기 주소들에도 문(requireManagerSector)이 있어야 합니다 — hiddenHrefs 가 함께 셉니다.
   */
  also?: string[];
}

// 시안 순서 그대로입니다
export const NAV: Record<Sector, NavItem[]> = {
  clinic: [
    { label: 'HOME', href: '/clinic', icon: 'home' },
    { label: '주문등록', href: '/clinic/orders/new', icon: 'new' },
    { label: '주문목록', href: '/clinic/orders', icon: 'list' },
    /*
      올라왔는데 주문서를 아직 안 쓴 스캔 (2026-10-02, 이름 2026-10-06).
      ★ '들어온 스캔' 이었는데 바꿨습니다 — 뭘 해야 하는 자리인지가 안 읽혔습니다.
        '접수' 는 안 씁니다. 덴플로우에서 접수는 **주문 상태** 이름이라 섞입니다.
      ★ 스캐너 PC 를 연결한 치과에만 보입니다. 안 쓰는 치과에는 평생 빈 칸입니다.
    */
    { label: '주문서 대기', href: '/clinic/scans', icon: 'new', needs: 'scanner' },
    { label: '배송조회', href: '/clinic/deliveries', icon: 'delivery' },
    { label: '정산', href: '/clinic/billing', icon: 'billing' },
    { label: '사용자', href: '/clinic/users', icon: 'users', staffHidden: true },
    { label: '게시판', href: '/clinic/notices', icon: 'board' },
  ],
  design_center: [
    { label: 'HOME', href: '/design', icon: 'home' },
    { label: '주문등록', href: '/design/orders/new', icon: 'new' },
    /*
      ★ 센터의 주문목록은 **접수 필터가 켜진 채** 열립니다 (사용자 요청 2026-10-20).
        센터가 목록을 여는 까닭은 거의 늘 "새로 들어온 것" 입니다. 접수 아이콘을
        한 번 더 누르면 꺼져 전체가 됩니다 (OrderQuickFilters 의 토글 규칙).
        활성 메뉴 판별은 물음표 앞까지만 봅니다 (SectorShell).
    */
    { label: '주문목록', href: '/design/orders?status=received', icon: 'list' },
    { label: '배송조회', href: '/design/deliveries', icon: 'delivery' },
    /*
      업체를 불러야 할 수거 (2026-12-09) — 치과가 요청하면 여기에 섭니다.
      ★ 관리자만 — 배송 업체를 부르는 것은 운영자의 일입니다 (사용자 "나한테 신호를 주는 화면").
        디자이너 메뉴는 사용자가 준 목록 그대로 둡니다.
    */
    { label: '수거', href: '/design/pickups', icon: 'delivery', staffHidden: true },
    /* 신터링 뒤 크라운을 가리는 종이 (2026-09-28) — 디자인 미리보기 하루치 */
    { label: '크라운 찾기', href: '/design/previews', icon: 'product' },
    { label: '정산관리', href: '/design/billing', icon: 'billing', staffHidden: true },
    { label: '사용자', href: '/design/users', icon: 'users', staffHidden: true },
    { label: '가입승인', href: '/design/signups', icon: 'approve', staffHidden: true },
    /*
      ★ '수가표 요청' 과 '상담용 종이' 를 **한 항목**으로 묶었습니다
        (사용자 요청 2026-09-30 — "항목이 너무 많아진다").
        안에서 탭으로 오갑니다 (components/contact/PriceSheetTabs).
    */
    { label: '수가표', href: '/design/contacts', icon: 'board', staffHidden: true },
    { label: '제품', href: '/design/products', icon: 'product', staffHidden: true },
    { label: '휴일', href: '/design/holidays', icon: 'holiday', staffHidden: true },
    { label: '임플란트', href: '/design/implants', icon: 'implant', staffHidden: true },
    /*
      ★ 내면값 관리 (사용자 요청 2026-08-17).
        메뉴는 관리자만 봅니다 — 값을 정하는 자리입니다.
        디자이너는 주문상세에서 치과명을 눌러 **봅니다** (거기가 쓰는 자리).
    */
    { label: '내면값', href: '/design/fit-values', icon: 'fit', staffHidden: true },
    { label: '통계', href: '/design/stats', icon: 'billing', staffHidden: true },
    /*
      ★ FlowTemp (사용자 요청 2026-12-02) — 임시치아가 지금 어떻게 돌고 있는지 한 화면에.
        남은 내보내기 횟수·멈춘 건·도는 건·치과별 건수. 관리자만 봅니다.
      ★ '기기 상태'(2026-10-16 — 치과 PC·설계 PC 가 잘 도는지)는 이 안의 탭이 됐습니다
        (같은 날, 사용자 "성질이 비슷하네 — 합치자"). 메뉴 줄은 뺐고 **주소(/design/devices)는 그대로**
        입니다 — 이미 나간 알림이 그 주소를 가리킵니다. 탭은 components/flowtemp/FlowTempTabs.
    */
    { label: 'FlowTemp', href: '/design/flowtemp', icon: 'list', staffHidden: true, also: ['/design/devices'] },
    { label: '게시판', href: '/design/notices', icon: 'board' },
  ],
  lab: [
    { label: 'HOME', href: '/lab', icon: 'home' },
    { label: '주문목록', href: '/lab/orders', icon: 'list' },
    { label: '배송조회', href: '/lab/shipments', icon: 'delivery' },
    /* 신터링 뒤 크라운을 가리는 종이 (사용자 요청 2026-09-28) */
    { label: '크라운 찾기', href: '/lab/previews', icon: 'product' },
    { label: '정산', href: '/lab/billing', icon: 'billing' },
    { label: '사용자', href: '/lab/users', icon: 'users', staffHidden: true },
    { label: '제품', href: '/lab/products', icon: 'product', staffHidden: true },
    { label: '게시판', href: '/lab/notices', icon: 'board' },
  ],
};

/**
 * 이 사람에게 보이는 메뉴.
 *
 * ★ 감춘 메뉴는 흐리게가 아니라 **아예 없습니다.**
 *   흐리게 두면 "왜 안 눌리냐" 를 묻습니다.
 */
export interface NavFeatures {
  /** 이 치과에 연결된 스캐너 PC 가 있는가 */
  scanner?: boolean;
}

export function visibleNav(
  sector: Sector,
  isManager: boolean,
  features: NavFeatures = {},
): NavItem[] {
  return NAV[sector]
    .filter((item) => !item.staffHidden || isManager)
    .filter((item) => item.needs !== 'scanner' || features.scanner === true);
}

/** 사용자에게 감춘 주소들 — 화면에 문이 달렸는지 테스트가 이걸로 봅니다 */
export function hiddenHrefs(sector: Sector): string[] {
  // ★ 탭으로 묶인 주소(also)도 함께 — 메뉴 줄이 없어져도 문은 있어야 합니다 (2026-12-02)
  return NAV[sector]
    .filter((item) => item.staffHidden && item.href)
    .flatMap((item) => [item.href as string, ...(item.also ?? [])]);
}
