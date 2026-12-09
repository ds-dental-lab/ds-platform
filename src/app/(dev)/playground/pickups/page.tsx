// =========================================================
// 놓을 위치: src/app/(dev)/playground/pickups/page.tsx
//
// 수거 화면과 치과의 요청 단추를 로그인 없이 보는 시연 화면 (2026-12-09).
// ★ 개발에서만 열립니다. 이름·주소·전화는 전부 지어낸 것이고, 단추는 서버를 부르지 않습니다.
// =========================================================

import PickupBoard from '@/components/pickup/PickupBoard';
import PickupRequestButton from '@/components/pickup/PickupRequestButton';
import RepairRequest from '@/components/order/RepairRequest';
import RemakeRequest from '@/components/order/RemakeRequest';
import { FALLBACK_TYPES } from '@/server/domain/prosthesis';
import type { OrderDetailItem } from '@/server/repositories/order';

/** 리페어 창을 보는 용 — 보내기는 누르지 마세요 (실제 접수 함수에 닿습니다) */
const tooth = (n: number): OrderDetailItem => ({
  id: `t${n}`,
  tooth_number: n,
  slot: 1,
  type_code: 'crown',
  material_code: 'zirconia',
  is_pontic: false,
  shade_system: null,
  shade_cervical: null,
  shade_incisal: null,
  implant_manufacturer: null,
  implant_type: null,
  implant_size: null,
  implant_screw: null,
  implant_option: null,
  has_gingival: false,
});
import type { RepairableOrder } from '@/server/repositories/repair';

// 지어낸 주문 — 리페어할 주문 고르는 창의 모양을 봅니다
const REPAIRABLE: RepairableOrder[] = [
  { id: 'r1', orderNo: 'ORD-261205-002', patientLabel: '김민서', status: 'completed', teeth: [16, 17], day: '2026-12-05' },
  { id: 'r2', orderNo: 'ORD-261203-004', patientLabel: '이서준', status: 'completed', teeth: [26], day: '2026-12-03' },
  { id: 'r3', orderNo: 'ORD-261208-001', patientLabel: '박지우', status: 'shipping', teeth: [35, 36, 37], day: '2026-12-08' },
];
import type { PickupBoardRow } from '@/server/repositories/pickup';

export const dynamic = 'force-dynamic';

const CENTER = 'center';

function row(over: Partial<PickupBoardRow>): PickupBoardRow {
  return {
    id: 'p',
    kind: 'impression',
    status: 'open',
    memo: null,
    createdAt: '2026-12-09T01:10:00Z',
    orderId: null,
    orderNo: null,
    patientLabel: null,
    clinicOrgId: 'c',
    labOrgId: CENTER,
    clinicName: '시연치과',
    address: '경기도 하남시 시연로 100, 3층',
    tel: '031-000-0000',
    destName: null,
    destAddress: null,
    destTel: null,
    visitDate: '2026-12-10',
    ...over,
  };
}

const ROWS: PickupBoardRow[] = [
  row({ id: 'a', clinicName: '연세치과', clinicOrgId: 'c1', memo: '데스크에 보관 중입니다 오전 중에 부탁드립니다' }),
  row({ id: 'b', clinicName: '미소치과', clinicOrgId: 'c2', labOrgId: 'lab1', destName: '시연기공소', destAddress: '서울시 송파구 시연길 7, 2층', destTel: '02-111-0000', orderId: 'o1', orderNo: 'ORD-261209-003', patientLabel: '김O서 (F/42)', memo: '인상체 수거', address: '서울시 강동구 시연대로 12', tel: '02-000-0000', createdAt: '2026-12-09T02:40:00Z' }),
  row({ id: 'e', clinicName: '미소치과', clinicOrgId: 'c2', memo: '모델도 같이 보냅니다', address: '서울시 강동구 시연대로 12', tel: '02-000-0000', createdAt: '2026-12-09T02:55:00Z' }),
  row({ id: 'c', clinicName: '하늘치과', clinicOrgId: 'c3', address: null, tel: null, createdAt: '2026-12-09T03:05:00Z' }),
  row({ id: 'd', clinicName: '고운이치과', clinicOrgId: 'c4', status: 'assigned', memo: '급한 건입니다', createdAt: '2026-12-07T07:20:00Z', visitDate: '2026-12-08' }),
];

export default async function PickupsPlayground({ searchParams }: { searchParams: Promise<{ empty?: string }> }) {
  const q = await searchParams;

  return (
    <div className="min-h-screen bg-[#F4F6F9] p-6">
      <div className="mx-auto max-w-[1100px] space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="text-[22px] font-extrabold tracking-[-0.03em] text-[#101828]">수거</h1>
          <div className="flex items-center gap-2 text-[12.5px] text-[#667085]">
            <RemakeRequest
              orderId="demo"
              status="completed"
              items={[tooth(35), tooth(36), tooth(37)]}
              scanFiles={[]}
              prosthesisCatalog={FALLBACK_TYPES}
              roles={['clinic']}
              today="2026-12-09"
              defaultDue="2026-12-15"
            />{' '}
            <RepairRequest
              orderId="demo"
              status="completed"
              items={[tooth(35), tooth(36), tooth(37)]}
              prosthesisCatalog={FALLBACK_TYPES}
              roles={['clinic']}
              today="2026-12-09"
              defaultDue="2026-12-15"
            />{' '}
            치과 HOME 의 단추 → <PickupRequestButton demo visit="12.10 (목) 오전" demoRepairRows={REPAIRABLE} />
          </div>
        </div>
        <PickupBoard rows={q.empty ? [] : ROWS} viewerOrgId={CENTER} orderBase="/design/orders" today="2026-12-09" demo />
      </div>
    </div>
  );
}
