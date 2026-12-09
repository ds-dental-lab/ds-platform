// =========================================================
// 놓을 위치: src/app/api/exocad/orders/[orderId]/route.ts
//
// PC 런처가 부르는 곳 — 주문 정보 + 스캔 파일 주소. (2026-09-09)
//
// ★ 문은 토큰입니다. 버튼이 10분짜리 토큰을 만들어 denflow:// 주소에
//   실었고, 런처는 그것만 들고 옵니다. 세션·쿠키 없음.
// ★ 관리자 열쇠(service role)로 읽습니다 — 런처에는 로그인이 없습니다.
//   그래서 **토큰이 곧 권한**이고, 토큰은 주문 하나에만 묶여 있습니다.
// ★ 파일 주소는 10분 삽니다. 스캔은 수십 MB 라 화면의 60초보다 길어야
//   하고, 흘러도 곧 죽습니다.
// ★ 받아 갔다는 시각을 exocad_exports 에 찍습니다 — 환자 이름과 스캔이
//   회사 PC 로 나가는 순간입니다. 누가 눌렀는지는 그 줄의 requested_by.
// =========================================================

import { withDownloadName } from '@/server/domain/storage-url';
import { after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyExocadToken } from '@/server/exocad/token';
import { buildExocadPayload, isExocadScanFile } from '@/server/domain/exocad';
import { fitMemo, hasFitMemo, memoProducts } from '@/server/domain/fit-value';
import { buildAbbr, type ProsthesisCatalog } from '@/server/domain/prosthesis';
import { fitForLauncher } from '@/server/repositories/fit-value';
import { todayInKst } from '@/server/domain/week';

export const dynamic = 'force-dynamic';

const BUCKET = 'order-files';
const URL_TTL_SECONDS = 10 * 60;

export async function GET(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const token = new URL(request.url).searchParams.get('t');
  const check = verifyExocadToken(orderId, token);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 401 });

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from('orders')
    .select(
      'id, order_no, created_at, patient_label, notes, clinic_org_id, patient:patients(name), ' +
        'clinic:organizations!orders_clinic_org_id_fkey(name), ' +
        'order_items(id, tooth_number, type_code, material_code, is_pontic, shade_cervical, shade_incisal), ' +
        'order_bridges(id, order_bridge_members(order_item_id)), ' +
        'order_files(id, kind, file_name, file_size, storage_path, upload_status, deleted_at)',
    )
    .eq('id', orderId)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!row) return Response.json({ error: '주문을 찾을 수 없습니다' }, { status: 404 });

  const order = row as unknown as {
    id: string;
    order_no: string;
    created_at: string;
    patient_label: string;
    notes: string | null;
    clinic_org_id: string;
    clinic: { name: string } | null;
    patient: { name: string } | null;
    order_items: {
      id: string;
      tooth_number: number;
      type_code: string;
      material_code: string;
      is_pontic: boolean;
      shade_cervical: string | null;
      shade_incisal: string | null;
    }[];
    order_bridges: { id: string; order_bridge_members: { order_item_id: string }[] }[];
    order_files: {
      id: string;
      kind: string;
      file_name: string;
      file_size: number | null;
      storage_path: string;
      upload_status: string;
      deleted_at: string | null;
    }[];
  };

  const scans = order.order_files.filter(
    (f) => !f.deleted_at && isExocadScanFile({ kind: f.kind, uploadStatus: f.upload_status }),
  );

  const signed = await Promise.all(
    scans.map(async (f) => {
      const { data } = await admin.storage
        .from(BUCKET)
        .createSignedUrl(f.storage_path, URL_TTL_SECONDS);
      // ★ 이름은 한 번만 인코딩해 직접 붙입니다 (domain/storage-url)
      return data ? { name: f.file_name, url: withDownloadName(data.signedUrl, f.file_name), size: f.file_size } : null;
    }),
  );

  /*
    ★ FlowTemp(자동 출력 제품)는 exocad 주문서에 안 넣습니다 (2026-10-15).
      덴트버드가 설계합니다. 크라운과 같은 주문에 들어오므로, 넣으면 런처가
      'exocad 로 못 옮긴 종류 — 손으로 추가하세요' 라고 엉뚱하게 시킵니다.
  */
  const { data: typeRows } = await admin
    .from('prosthesis_types')
    .select('code, abbr, auto_pipeline, abbr_material_only, prosthesis_materials(code, abbr)');
  const types = (typeRows ?? []) as unknown as {
    code: string;
    abbr: string;
    auto_pipeline: boolean;
    abbr_material_only: boolean;
    prosthesis_materials: { code: string; abbr: string }[] | null;
  }[];
  const autoCodes = new Set(types.filter((t) => t.auto_pipeline).map((t) => t.code));
  const exocadItems = order.order_items.filter((it) => !autoCodes.has(it.type_code));

  /*
    ★ 메모 창 맨 위에 적을 이 주문의 제품 (2026-12-08 — SCRP 인지 Cementation 인지).
      이름은 화면과 같은 규칙(buildAbbr)으로 짓습니다. 제품표를 못 읽으면 코드가 그대로 나갑니다
      ('implant/abut_zir_scrp') — 빈 칸보다 낫고, 틀린 이름보다 낫습니다.
  */
  const abbrCatalog = types.map((t) => ({
    code: t.code,
    abbr: t.abbr,
    abbrMaterialOnly: t.abbr_material_only,
    materials: t.prosthesis_materials ?? [],
  })) as unknown as ProsthesisCatalog;
  const products = memoProducts(
    exocadItems.map((it) => ({ toothNumber: it.tooth_number, typeCode: it.type_code, materialCode: it.material_code })),
    (typeCode, materialCode) => buildAbbr(abbrCatalog, typeCode, materialCode),
  );

  const { payload, unknownTypes } = buildExocadPayload({
    orderId: order.id,
    orderNo: order.order_no,
    patientName: order.patient?.name ?? order.patient_label,
    orderDate: order.created_at.slice(0, 10),
    items: exocadItems.map((it) => ({
      id: it.id,
      toothNumber: it.tooth_number,
      typeCode: it.type_code,
      isPontic: it.is_pontic,
    })),
    bridges: order.order_bridges.map((b) => ({
      memberItemIds: b.order_bridge_members.map((m) => m.order_item_id),
    })),
    files: signed.filter((f): f is NonNullable<typeof f> => f !== null),
  });

  /*
    ★ exocad 옆에 띄울 그 치과의 메모 (2026-12-02 — domain/fit-value 의 fitMemo).
      못 읽어도 주문을 보내는 일은 그대로 갑니다 — 메모 때문에 exocad 가 안 열리면 안 됩니다.
      다만 못 읽은 것을 '적어 둔 것이 없다' 로 보이지 않게, 그때는 memoError 를 싣습니다.
  */
  const fit = await fitForLauncher(admin, order.clinic_org_id);
  const memo = fit.ok
    ? fitMemo({
        clinicName: order.clinic?.name ?? '',
        values: fit.values,
        orderNote: order.notes,
        lastChangedAt: fit.lastChangedAt,
        today: todayInKst(),
      })
    : null;

  after(async () => {
    await admin
      .from('exocad_exports')
      .update({ fetched_at: new Date().toISOString() })
      .eq('order_id', orderId)
      .is('fetched_at', null);
  });

  return Response.json(
    {
      ...payload,
      unknownTypes,
      memo: memo && hasFitMemo(memo) ? memo : null,
      memoError: !fit.ok,
      // ★ 메모가 없는 치과도 제품은 봅니다 — 그래서 memo 밖에 따로 싣습니다
      clinicName: order.clinic?.name ?? '',
      products,
      // ★ 깎을 블록의 색 (2026-12-09) — 런처가 케이스 폴더에 적어 두고 밀링 분류기가 읽습니다.
      //   exocad 는 쉐이드를 모릅니다. 치아 번호와 쉐이드뿐이라 환자 정보는 늘지 않습니다.
      shades: exocadItems.map((it) => ({
        tooth: it.tooth_number,
        cervical: it.shade_cervical,
        incisal: it.shade_incisal,
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
