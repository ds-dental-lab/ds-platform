import { describe, expect, it } from 'vitest';
// ---------- 수거 요청 — 치과가 누르고, 센터가 업체를 부른다 (2026-12-09) ----------
import {
  canBookPickup,
  canCancelPickup,
  canUnbookPickup,
  cleanPickupMemo,
  pickupClipboard,
  sortPickupBoard,
  PICKUP_MEMO_MAX,
} from '@/server/domain/pickup';

describe('수거 요청의 문', () => {
  it('업체 신청함은 센터만, 수거대기일 때만', () => {
    expect(canBookPickup({ viewerOrgType: 'design_center', pickupStatus: 'open' })).toBe(true);
    expect(canBookPickup({ viewerOrgType: 'design_center', pickupStatus: 'assigned' })).toBe(false);
    expect(canBookPickup({ viewerOrgType: 'clinic', pickupStatus: 'open' })).toBe(false);
    expect(canBookPickup({ viewerOrgType: 'lab', pickupStatus: 'open' })).toBe(false);
  });

  it('되돌리기는 센터만, 업체 신청함일 때만', () => {
    expect(canUnbookPickup({ viewerOrgType: 'design_center', pickupStatus: 'assigned' })).toBe(true);
    expect(canUnbookPickup({ viewerOrgType: 'design_center', pickupStatus: 'done' })).toBe(false);
  });

  it('치과는 자기가 낸, 주문 없는, 수거대기인 것만 취소', () => {
    const base = { viewerOrgId: 'c1', clinicOrgId: 'c1', orderId: null, pickupStatus: 'open' };
    expect(canCancelPickup(base)).toBe(true);
    expect(canCancelPickup({ ...base, viewerOrgId: 'c2' })).toBe(false);
    // ★ 주문에 딸린 수거를 지우면 제작이 물건 없이 풀립니다
    expect(canCancelPickup({ ...base, orderId: 'o1' })).toBe(false);
    // ★ 업체를 부른 뒤에는 기사가 오고 있습니다
    expect(canCancelPickup({ ...base, pickupStatus: 'assigned' })).toBe(false);
  });
});

describe('수거 화면의 도우미', () => {
  it('메모는 줄바꿈을 펴고 상한에서 자른다', () => {
    expect(cleanPickupMemo('  데스크에\n보관   중  ')).toBe('데스크에 보관 중');
    expect(cleanPickupMemo('가'.repeat(500))).toHaveLength(PICKUP_MEMO_MAX);
  });

  it('불러야 할 것이 위, 그 안에서는 먼저 온 것부터', () => {
    const rows = [
      { id: 'a', status: 'assigned', createdAt: '2026-12-09T01:00:00Z' },
      { id: 'b', status: 'open', createdAt: '2026-12-09T03:00:00Z' },
      { id: 'c', status: 'open', createdAt: '2026-12-09T02:00:00Z' },
    ];
    expect(sortPickupBoard(rows).map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('붙여 넣을 글은 빈 칸을 건너뛴다', () => {
    expect(pickupClipboard({ clinicName: '가치과', address: '서울시 어딘가 1', tel: null, memo: ' ' })).toBe(
      '가치과\n서울시 어딘가 1',
    );
  });
});

import { pendingByClinic } from '@/server/domain/pickup';

describe('수거 화면 — 받는 곳과 같은 치과 (2026-12-09)', () => {
  it('받는 곳이 있으면 보내는 곳과 갈라 적는다', () => {
    expect(
      pickupClipboard({
        clinicName: '가치과',
        address: '서울 1',
        tel: '02-1',
        memo: null,
        destName: '나기공소',
        destAddress: '서울 2',
        destTel: null,
      }),
    ).toBe('[보내는 곳]\n가치과\n서울 1\n02-1\n\n[받는 곳]\n나기공소\n서울 2');
  });

  it('같은 치과의 대기 건을 센다 — 기사를 두 번 부르지 않게', () => {
    const count = pendingByClinic([{ clinicOrgId: 'a' }, { clinicOrgId: 'b' }, { clinicOrgId: 'a' }]);
    expect(count.get('a')).toBe(2);
    expect(count.get('b')).toBe(1);
  });
});

import { repairAlreadyRunning } from '@/server/domain/pickup';

describe('같은 보철의 리페어를 두 번 넣지 않게 (2026-12-09)', () => {
  const running = [{ orderNo: 'ORD-1', status: 'production_wait', teeth: [16, 17] }];

  it('진행 중인 리페어와 치아가 겹치면 그 치아와 주문번호를 돌려준다', () => {
    expect(repairAlreadyRunning([17, 26], running)).toEqual({ orderNo: 'ORD-1', teeth: [17] });
  });

  it('다른 치아는 따로 넣을 수 있다', () => {
    expect(repairAlreadyRunning([26], running)).toBeNull();
  });

  it('돌려보낸 뒤(배송·완료)에는 다시 넣을 수 있다', () => {
    expect(repairAlreadyRunning([16], [{ orderNo: 'ORD-1', status: 'shipping', teeth: [16] }])).toBeNull();
    expect(repairAlreadyRunning([16], [{ orderNo: 'ORD-1', status: 'completed', teeth: [16] }])).toBeNull();
  });
});
