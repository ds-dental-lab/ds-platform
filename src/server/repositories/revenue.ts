// =========================================================
// 놓을 위치: src/server/repositories/revenue.ts
//
// 매출 통계가 읽는 것 — 기간 안에 **배송된** 보철을 한 줄씩, 그 날의 치과 단가로.
// (사용자 요청 2026-12-10)
//
// ★ 값은 정산·디자이너 능률(repositories/stats 의 addShippedAmounts)과 **같은 셈**입니다.
//   제품 기본가 → 치과별 단가가 있으면 그것 → 배송일에 유효했던 값.
//   셈이 갈리면 "통계는 이런데 청구서는 저렇다" 가 생깁니다. 단가 규칙을 바꿀 땐 셋을 같이.
// ★ 리메이크·리페어(is_billable = false)도 읽습니다 — 금액은 0, 건수에만 셉니다.
// ★ 디자인센터 관리자만 부릅니다 (판매가가 들어 있습니다 — ds-flow-price-isolation).
//   부르는 쪽(page)이 requireManagerSector 로 막고, 주문·단가 표의 RLS 가 한 번 더 막습니다.
// =========================================================

import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getProsthesisCatalog } from '@/server/repositories/prosthesis';
import { itemAmount } from '@/server/domain/billing';
import { resolvePartyPrice } from '@/server/domain/pricing';
import { specLabel } from '@/server/domain/prosthesis';
import { loadDatedOverrides, priceDay } from '@/server/repositories/price-history';
import type { SaleRow } from '@/server/domain/revenue';

/** 한 번에 받는 줄 수 — Supabase 는 1000줄에서 말없이 자릅니다 */
const PAGE = 1000;

interface ShippedRow {
  id: string;
  clinic_org_id: string;
  is_billable: boolean;
  is_remake: boolean;
  is_repair: boolean;
  shipped_at: string;
  clinic: { name: string } | null;
  order_items:
    | { type_code: string; material_code: string; is_pontic: boolean; has_gingival: boolean }[]
    | null;
}

interface Base {
  id: string;
  code: string;
  price: number | null;
  pontic_price: number | null;
  pink_price: number | null;
  prosthesis_types: { code: string } | null;
}

/**
 * from ~ to (한국 달력, 'YYYY-MM-DD') 에 배송된 보철 줄들.
 *
 * ★ 못 읽으면 던집니다. 틀린 매출은 안 뜨는 매출보다 나쁩니다.
 */
export async function getSaleRows(from: string, to: string): Promise<SaleRow[]> {
  const supabase = await createClient();

  const start = `${from}T00:00:00+09:00`;
  const end = `${to}T23:59:59.999+09:00`;

  const orders: ShippedRow[] = [];
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await supabase
      .from('orders')
      .select(
        'id, clinic_org_id, is_billable, is_remake, is_repair, shipped_at, ' +
          'order_items(type_code, material_code, is_pontic, has_gingival), ' +
          'clinic:organizations!orders_clinic_org_id_fkey(name)',
      )
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .not('shipped_at', 'is', null)
      .gte('shipped_at', start)
      .lte('shipped_at', end)
      .order('id')
      .range(at, at + PAGE - 1);

    if (error) throw new Error(`매출을 읽지 못했습니다: ${error.message}`);
    orders.push(...((data ?? []) as unknown as ShippedRow[]));
    if (!data || data.length < PAGE) break;
  }

  if (orders.length === 0) return [];

  const [catalog, baseRes, priceAt] = await Promise.all([
    getProsthesisCatalog({ includeInactive: true }),
    supabase
      .from('prosthesis_materials')
      .select('id, code, price, pontic_price, pink_price, prosthesis_types!inner(code)'),
    loadDatedOverrides(supabase, 'clinic'),
  ]);

  if (baseRes.error) throw new Error(`단가표를 읽지 못했습니다: ${baseRes.error.message}`);

  const baseOf = new Map<string, Base>();
  for (const row of (baseRes.data ?? []) as unknown as Base[]) {
    const typeCode = row.prosthesis_types?.code;
    if (typeCode) baseOf.set(`${typeCode}/${row.code}`, row);
  }

  const out: SaleRow[] = [];

  for (const order of orders) {
    const day = priceDay(order.shipped_at);
    const kind: SaleRow['kind'] = order.is_repair ? 'repair' : order.is_remake ? 'remake' : 'new';

    for (const item of order.order_items ?? []) {
      const key = `${item.type_code}/${item.material_code}`;
      let amount = 0;
      let unpriced = false;

      if (order.is_billable) {
        const base = baseOf.get(key);
        const over = base ? priceAt(order.clinic_org_id, base.id, day) : null;

        const money = itemAmount({
          isPontic: item.is_pontic,
          hasGingival: item.has_gingival,
          price: resolvePartyPrice(base?.price ?? null, over?.price ?? null, 'clinic'),
          ponticPrice: resolvePartyPrice(base?.pontic_price ?? null, over?.ponticPrice ?? null, 'clinic'),
          pinkPrice: resolvePartyPrice(base?.pink_price ?? null, over?.pinkPrice ?? null, 'clinic'),
        });

        amount = money.amount;
        unpriced = money.unpriced;
      }

      out.push({
        orderId: order.id,
        day,
        clinicOrgId: order.clinic_org_id,
        clinicName: order.clinic?.name ?? '',
        productKey: key,
        productName: specLabel(catalog, item.type_code, item.material_code),
        kind,
        amount,
        unpriced,
      });
    }
  }

  return out;
}
