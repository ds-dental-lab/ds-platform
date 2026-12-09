// =========================================================
// 놓을 위치: src/components/pickup/PickupBoard.tsx
//
// 센터의 수거 화면 — **업체를 불러야 할 곳**이 한눈에. (2026-12-09)
//
// ★ 수거는 치과기공물 전문 배송 업체가 다닙니다. 치과는 업체에 직접 신청하지 못하고
//   센터를 거칩니다 — 이 화면이 그 신호입니다 (사용자 결정 2026-12-09).
//   센터는 여기서 주소를 복사해 업체 앱에 신청하고 '업체 신청함' 을 누릅니다.
//   나중에 업체와 연동하면 그 단추가 자동이 됩니다.
// ★ PC(/design/pickups)와 폰(/m/pickups)이 같은 것을 씁니다. 업체 앱이 폰에 있으니
//   폰에서 복사해 바로 붙여 넣는 길이 본래 쓰임입니다 — 그래서 카드로 그립니다.
// ★ 누를 수 있는지는 domain/pickup 이 정하고, 막는 곳은 서비스와 DB(pickup_guard)입니다.
// =========================================================

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { submitPickupBooked, submitPickupComplete } from '@/server/actions/pickup';
import {
  canBookPickup,
  canCompletePickup,
  canUnbookPickup,
  pendingByClinic,
  pickupClipboard,
  sortPickupBoard,
} from '@/server/domain/pickup';
import { PICKUP_KIND_LABEL } from '@/lib/format/pickup';
import type { PickupBoardRow } from '@/server/repositories/pickup';

export interface PickupBoardProps {
  rows: PickupBoardRow[];
  viewerOrgId: string | null;
  /** 주문을 여는 주소의 뿌리 — PC 는 /design/orders, 폰은 /m/orders */
  orderBase: string;
  /** 놀이터에서는 단추가 서버를 부르지 않습니다 */
  demo?: boolean;
}

/**
 * 요청 시각 — **한국 시간으로 고정**합니다.
 * ★ 기계의 시간대를 쓰면 서버(UTC)가 그린 글자와 브라우저가 그린 글자가 달라 화면이 깜빡입니다.
 */
const when = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

export default function PickupBoard({ rows, viewerOrgId, orderBase, demo = false }: PickupBoardProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const sorted = sortPickupBoard(rows);
  const toBook = sorted.filter((r) => r.status === 'open');
  const booked = sorted.filter((r) => r.status !== 'open');
  const sameClinic = pendingByClinic(rows);

  async function run(id: string, work: () => Promise<{ ok: boolean; error?: string }>) {
    if (demo) return;
    setError('');
    setBusyId(id);
    const result = await work();
    setBusyId(null);
    if (!result.ok) {
      setError(result.error ?? '처리하지 못했습니다');
      return;
    }
    startTransition(() => router.refresh());
  }

  async function copy(row: PickupBoardRow) {
    try {
      await navigator.clipboard.writeText(pickupClipboard(row));
      setCopiedId(row.id);
      setTimeout(() => setCopiedId((id) => (id === row.id ? null : id)), 1800);
    } catch {
      setError('복사하지 못했습니다. 주소를 길게 눌러 복사해 주세요');
    }
  }

  function card(row: PickupBoardRow) {
    const busy = busyId === row.id;
    const viewer = { viewerOrgType: 'design_center', pickupStatus: row.status };
    const canComplete = canCompletePickup({ viewerOrgId, labOrgId: row.labOrgId, pickupStatus: row.status });

    return (
      <li key={row.id} className="rounded-xl border border-[#E4E7EC] bg-white px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <b className="text-[16px] font-bold text-[#101828]">{row.clinicName}</b>
              <span className="text-[12.5px] text-[#98A2B3] tabular-nums">{when(row.createdAt)} 요청</span>
            </p>
            <p className="mt-1 text-[13px] text-[#667085]">
              {row.orderId ? (
                <Link href={`${orderBase}/${row.orderId}`} className="font-semibold text-[#1279E8] hover:underline">
                  {PICKUP_KIND_LABEL[row.kind] ?? row.kind} · {row.patientLabel || row.orderNo}
                </Link>
              ) : (
                '치과가 직접 요청'
              )}
            </p>
          </div>
          <span
            className={
              'shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ' +
              (row.status === 'open' ? 'bg-[#FFF4E5] text-[#B25E09]' : 'bg-[#EEF4FF] text-[#1554C8]')
            }
          >
            {row.status === 'open' ? '수거대기' : '업체 신청함'}
          </span>
        </div>

        <dl className="mt-3 space-y-1.5 text-[13.5px]">
          <div className="flex gap-3">
            <dt className="w-9 shrink-0 text-[#98A2B3]">주소</dt>
            <dd className="min-w-0 flex-1 text-[#344054]">{row.address || <span className="text-[#B42318]">주소가 비어 있습니다</span>}</dd>
          </div>
          <div className="flex gap-3">
            <dt className="w-9 shrink-0 text-[#98A2B3]">전화</dt>
            <dd>
              {row.tel ? (
                <a href={`tel:${row.tel.replace(/\D/g, '')}`} className="font-semibold tabular-nums text-[#1279E8]">
                  {row.tel}
                </a>
              ) : (
                <span className="text-[#98A2B3]">없음</span>
              )}
            </dd>
          </div>
          {row.memo && (
            <div className="flex gap-3">
              <dt className="w-9 shrink-0 text-[#98A2B3]">메모</dt>
              <dd className="min-w-0 flex-1 text-[#344054]">{row.memo}</dd>
            </div>
          )}
          {/* ★ 물건이 갈 곳 — 업체 앱의 도착지입니다. 우리가 받는 것이면 적지 않습니다 */}
          {row.labOrgId !== viewerOrgId && (
            <div className="flex gap-3 border-t border-dashed border-[#E4E7EC] pt-1.5">
              <dt className="w-9 shrink-0 text-[#98A2B3]">도착</dt>
              <dd className="min-w-0 flex-1 text-[#344054]">
                {row.destName ? (
                  <>
                    <b className="font-semibold">{row.destName}</b>
                    {row.destAddress ? ` · ${row.destAddress}` : <span className="text-[#B42318]"> · 주소가 비어 있습니다</span>}
                    {row.destTel && <span className="tabular-nums text-[#667085]"> · {row.destTel}</span>}
                  </>
                ) : (
                  <span className="text-[#B42318]">받는 곳이 아직 정해지지 않았습니다</span>
                )}
              </dd>
            </div>
          )}
        </dl>

        {(sameClinic.get(row.clinicOrgId) ?? 0) > 1 && (
          <p className="mt-2.5 rounded-md bg-[#FFF8EB] px-3 py-1.5 text-[12.5px] font-semibold text-[#B25E09]">
            이 치과에 대기 중인 수거가 {sameClinic.get(row.clinicOrgId)}건입니다 — 한 번에 불러도 되는지 확인해 주세요.
          </p>
        )}

        <div className="mt-3.5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => copy(row)}
            className="h-10 rounded-lg border border-[#D0D5DD] px-3.5 text-[13.5px] font-semibold text-[#344054] hover:border-[#1279E8] hover:text-[#1279E8]"
          >
            {copiedId === row.id ? '복사했습니다' : '주소·전화 복사'}
          </button>

          {canBookPickup(viewer) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(row.id, () => submitPickupBooked(row.id, true))}
              className="h-10 rounded-lg bg-[#1279E8] px-4 text-[13.5px] font-bold text-white hover:bg-[#0F6BD0] disabled:opacity-50"
            >
              {busy ? '처리 중…' : '업체 신청함'}
            </button>
          )}

          {canUnbookPickup(viewer) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(row.id, () => submitPickupBooked(row.id, false))}
              className="h-10 rounded-lg px-3 text-[13px] font-semibold text-[#667085] hover:text-[#101828] disabled:opacity-50"
            >
              신청 표시 되돌리기
            </button>
          )}

          {/* ★ 수거완료는 물건을 받은 쪽만 — 주문 없이 낸 수거와 자사 제작은 센터가 받습니다 */}
          {canComplete && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(row.id, () => submitPickupComplete(row.id))}
              className="ml-auto h-10 rounded-lg border border-[#12B76A] px-4 text-[13.5px] font-bold text-[#067647] hover:bg-[#ECFDF3] disabled:opacity-50"
            >
              물건 받음 · 수거완료
            </button>
          )}
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-6">
      {error && <p className="rounded-lg bg-[#FEF3F2] px-4 py-3 text-[13.5px] text-[#B42318]">{error}</p>}

      <section>
        <h2 className="flex items-baseline gap-2 text-[15px] font-bold text-[#101828]">
          업체를 불러야 할 곳
          <span className="text-[13px] font-semibold text-[#B25E09] tabular-nums">{toBook.length}</span>
        </h2>
        {toBook.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-[#D0D5DD] px-5 py-10 text-center text-[14px] text-[#98A2B3]">
            부를 곳이 없습니다.
          </p>
        ) : (
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">{toBook.map(card)}</ul>
        )}
      </section>

      {booked.length > 0 && (
        <section>
          <h2 className="flex items-baseline gap-2 text-[15px] font-bold text-[#101828]">
            업체를 부른 곳 — 물건을 기다리는 중
            <span className="text-[13px] font-semibold text-[#667085] tabular-nums">{booked.length}</span>
          </h2>
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">{booked.map(card)}</ul>
        </section>
      )}
    </div>
  );
}
