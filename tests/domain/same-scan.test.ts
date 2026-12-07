// =========================================================
// 놓을 위치: tests/domain/same-scan.test.ts
// 같은 스캔으로 같은 것을 두 번 주문하지 못하게 (2026-12-07)
// =========================================================

import { describe, it, expect } from 'vitest';
import {
  sameScan,
  sameItem,
  findSameScanOrder,
  usableSizes,
  sameScanMessage,
  sameTeeth,
  SINGLE_FILE_MIN_BYTES,
} from '@/server/domain/same-scan';

// 12월 7일 실제 두 주문의 스캔 크기
const real = [1129577, 2138564, 2709784, 3691809, 5189384, 8967634];

describe('같은 스캔인가', () => {
  it('크기가 전부 짝이 맞으면 같다 — 순서는 상관없다', () => {
    expect(sameScan(real, [...real].reverse())).toBe(true);
  });

  it('하나라도 다르면 다르다', () => {
    expect(sameScan(real, [...real.slice(0, 5), 8967635])).toBe(false);
  });

  it('한쪽이 다른 쪽에 통째로 들어 있으면 같다', () => {
    expect(sameScan(real, [...real, 4444444])).toBe(true);
    expect(sameScan(real.slice(0, 3), real)).toBe(true);
  });

  it('같은 크기 파일이 둘이면 둘 다 있어야 한다', () => {
    expect(sameScan([500000, 500000], [500000, 700000])).toBe(false);
    expect(sameScan([500000, 500000], [500000, 500000, 700000])).toBe(true);
  });

  it('파일 하나는 충분히 클 때만 견준다', () => {
    expect(sameScan([SINGLE_FILE_MIN_BYTES], [SINGLE_FILE_MIN_BYTES])).toBe(true);
    expect(sameScan([5000], [5000])).toBe(false);
  });

  it('크기를 모르면 같다고 하지 않는다', () => {
    expect(sameScan([], real)).toBe(false);
    expect(sameScan(real, [])).toBe(false);
  });
});

describe('크기 고르기', () => {
  it('모르는 것·0 은 뺀다', () => {
    expect(usableSizes([10, null, undefined, 0, 20, NaN])).toEqual([10, 20]);
  });
});

describe('같은 것을 시키는가', () => {
  it('같은 치아 같은 제품', () => {
    expect(sameItem([{ tooth: 16, typeCode: 'temp' }], [{ tooth: 16, typeCode: 'temp' }])).toBe(true);
  });
  it('치아가 다르면 아니다', () => {
    expect(sameItem([{ tooth: 16, typeCode: 'temp' }], [{ tooth: 17, typeCode: 'temp' }])).toBe(false);
  });
  it('제품이 다르면 아니다', () => {
    expect(sameItem([{ tooth: 16, typeCode: 'crown' }], [{ tooth: 16, typeCode: 'temp' }])).toBe(false);
  });
  it('여럿 중 하나만 겹쳐도 같다', () => {
    expect(
      sameItem(
        [{ tooth: 16, typeCode: 'crown' }, { tooth: 17, typeCode: 'crown' }],
        [{ tooth: 17, typeCode: 'crown' }],
      ),
    ).toBe(true);
  });
});

describe('같은 주문 찾기', () => {
  const before = [
    { orderId: 'a', orderNo: 'ORD-A', scanSizes: [1, 2], items: [{ tooth: 16, typeCode: 'temp' }] },
    { orderId: 'b', orderNo: 'ORD-B', scanSizes: real, items: [{ tooth: 26, typeCode: 'temp' }] },
    { orderId: 'c', orderNo: 'ORD-C', scanSizes: real, items: [{ tooth: 16, typeCode: 'temp' }] },
  ];

  it('스캔도 같고 치아·제품도 같은 주문을 찾는다', () => {
    const hit = findSameScanOrder({ scanSizes: real, items: [{ tooth: 16, typeCode: 'temp' }] }, before);
    expect(hit?.orderNo).toBe('ORD-C');
  });

  it('스캔만 같고 치아가 다르면 막지 않는다', () => {
    expect(findSameScanOrder({ scanSizes: real, items: [{ tooth: 36, typeCode: 'temp' }] }, before)).toBeNull();
  });

  it('스캔만 같고 제품이 다르면 막지 않는다 (모델리스 뒤의 임시치아)', () => {
    expect(findSameScanOrder({ scanSizes: real, items: [{ tooth: 16, typeCode: 'crown' }] }, before)).toBeNull();
  });

  it('치아는 같아도 스캔이 다르면 막지 않는다 (다시 찍어 온 것)', () => {
    expect(
      findSameScanOrder({ scanSizes: [9, 8, 7], items: [{ tooth: 16, typeCode: 'temp' }] }, before),
    ).toBeNull();
  });

  it('겹치는 치아를 작은 것부터 한 번씩 돌려준다', () => {
    expect(
      sameTeeth(
        [{ tooth: 27, typeCode: 'temp' }, { tooth: 26, typeCode: 'temp' }, { tooth: 16, typeCode: 'crown' }],
        [{ tooth: 26, typeCode: 'temp' }, { tooth: 27, typeCode: 'temp' }, { tooth: 16, typeCode: 'temp' }],
      ),
    ).toEqual([26, 27]);
  });

  it('말에 주문번호가 들어간다', () => {
    expect(sameScanMessage('ORD-C')).toContain('ORD-C');
  });
});

// ---------------------------------------------------------
// ★ 리메이크·리페어·재스캔은 **같은 스캔을 다시 쓰는 것이 정상**입니다.
//   이 길들이 막히면 안 되므로, 검사는 새 주문 등록(createOrder) 한 곳에만 둡니다.
//   누가 나중에 다른 길에 붙이면 여기서 걸립니다 (사용자 지적 2026-12-07).
// ---------------------------------------------------------
import { readFileSync, existsSync } from 'node:fs';

describe('막는 곳은 새 주문 등록 하나뿐', () => {
  const read = (p: string) => readFileSync(p, 'utf8');

  it('새 주문 등록은 검사한다 — 치과일 때만', () => {
    const src = read('src/server/services/order.ts');
    expect(src).toContain('findSameScanBefore(');
    expect(src).toMatch(/org\.org_type === 'clinic' && !input\.allowSameScan\) \{\s*const same = await findSameScanBefore/);
  });

  it('막히면 화면은 띠가 아니라 창을 띄운다', () => {
    const form = read('src/components/order/NewOrderForm.tsx');
    expect(form).toContain('if (result.sameScan) setSameScan(result.sameScan);');
    expect(form).toContain('이미 접수된 주문입니다');
  });

  it('치과가 알고도 넣겠다면 넣는다 — 단추가 allowSameScan 으로 다시 보낸다', () => {
    const form = read('src/components/order/NewOrderForm.tsx');
    expect(form).toContain('하나 더 등록');
    expect(form).toContain('아니요');
    expect(form).toContain('void handleSubmit(true);');
    expect(form).toContain('allowSameScan,');
    // ★ 맨 아래 주문완료 단추는 **인자 없이** 불러야 합니다 — 클릭 이벤트가 true 로 읽히면 검사가 통째로 꺼집니다
    expect(form).not.toContain('onClick={handleSubmit}');
    expect(form).not.toContain('디자인센터에 알려 주세요');
  });

  it.each(['remake', 'rescan', 'repair'])('%s 은 검사하지 않는다', (name) => {
    const path = `src/server/services/${name}.ts`;
    if (!existsSync(path)) return;
    const src = read(path);
    expect(src).not.toContain('same-scan');
    expect(src).not.toMatch(/\bcreateOrder\(/);
  });
});
