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
// ★ 모양을 다시 짰습니다 (2026-12-09, 사용자 "요청일 표시랑 거절 버튼 · 좀 세련되게").
//   카드 왼쪽 위에 **방문 예정일**을 달력 조각으로 — 업체 앱에 넣을 날짜가 가장 먼저 보입니다.
//   거절은 카드 안에서 사유를 고르고 보냅니다. 브라우저 확인창을 띄우지 않습니다.
// ★ 누를 수 있는지는 domain/pickup 이 정하고, 막는 곳은 서비스와 DB(pickup_guard)입니다.
// =========================================================

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { submitPickupBooked, submitPickupComplete, submitPickupReject } from '@/server/actions/pickup';
import {
  canBookPickup,
  canCompletePickup,
  canRejectPickup,
  canUnbookPickup,
  pendingByClinic,
  pickupClipboard,
  pickupVisitLabel,
  sortPickupBoard,
  PICKUP_REJECT_MAX,
  PICKUP_REJECT_REASONS,
} from '@/server/domain/pickup';
import { getWeekday, WEEKDAY_LABEL } from '@/server/domain/week';
import { PICKUP_KIND_LABEL } from '@/lib/format/pickup';
import type { PickupBoardRow } from '@/server/repositories/pickup';

export interface PickupBoardProps {
  rows: PickupBoardRow[];
  viewerOrgId: string | null;
  /** 주문을 여는 주소의 뿌리 — PC 는 /design/orders, 폰은 /m/orders */
  orderBase: string;
  /** 오늘 (KST) — 방문 예정일이 지났는지 가립니다. 서버가 줍니다 (브라우저 시계로 셈하면 화면이 깜빡입니다) */
  today: string;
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

export default function PickupBoard({ rows, viewerOrgId, orderBase, today, demo = false }: PickupBoardProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const sorted = sortPickupBoard(rows);
  const toBook = sorted.filter((r) => r.status === 'open');
  const booked = sorted.filter((r) => r.status !== 'open');
  const sameClinic = pendingByClinic(rows);

  async function run(id: string, work: () => Promise<{ ok: boolean; error?: string }>): Promise<boolean> {
    if (demo) return true;
    setError('');
    setBusyId(id);
    const result = await work();
    setBusyId(null);
    if (!result.ok) {
      setError(result.error ?? '처리하지 못했습니다');
      return false;
    }
    startTransition(() => router.refresh());
    return true;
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

  function openReject(id: string) {
    setError('');
    setReason('');
    setRejectId(id);
  }

  async function sendReject(id: string) {
    if (!reason.trim()) return setError('거절하는 까닭을 적어 주세요. 치과에 그대로 전해집니다');
    if (await run(id, () => submitPickupReject(id, reason))) setRejectId(null);
  }

  function card(row: PickupBoardRow) {
    const busy = busyId === row.id;
    const viewer = { viewerOrgType: 'design_center', pickupStatus: row.status };
    const canComplete = canCompletePickup({ viewerOrgId, labOrgId: row.labOrgId, pickupStatus: row.status });
    const canReject = canRejectPickup({ ...viewer, orderId: row.orderId });
    const open = row.status === 'open';
    // ★ 예정일이 지났는데 아직 안 가져온 건 — 기사가 안 갔거나, 수거완료를 안 눌렀거나
    const late = row.visitDate < today;
    const rejecting = rejectId === row.id;
    const same = sameClinic.get(row.clinicOrgId) ?? 0;

    return (
      <li
        key={row.id}
        className="flex flex-col overflow-hidden rounded-2xl border border-[#E6E9EF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-shadow hover:shadow-[0_6px_20px_-8px_rgba(16,24,40,0.16)]"
      >
        {/* ---------- 머리 — 언제, 어디 ---------- */}
        <div className="flex items-start gap-4 px-5 pt-5">
          <DateTile date={row.visitDate} late={late} muted={!open} />

          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-start gap-2">
              <b className="min-w-0 flex-1 truncate text-[17px] font-extrabold tracking-[-0.02em] text-[#101828]">
                {row.clinicName}
              </b>
              <span
                className={
                  'mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold ' +
                  (open ? 'bg-[#FFF4E5] text-[#B25E09]' : 'bg-[#EEF4FF] text-[#1554C8]')
                }
              >
                <span className={'h-1.5 w-1.5 rounded-full ' + (open ? 'bg-[#F79009]' : 'bg-[#2E90FA]')} />
                {open ? '수거대기' : '업체 신청함'}
              </span>
            </div>

            <p className="mt-1 text-[12.5px] text-[#667085]">
              {row.orderId ? (
                <Link href={`${orderBase}/${row.orderId}`} className="font-semibold text-[#1279E8] hover:underline">
                  {PICKUP_KIND_LABEL[row.kind] ?? row.kind} · {row.patientLabel || row.orderNo}
                </Link>
              ) : (
                '치과가 직접 요청'
              )}
              <span className="mx-1.5 text-[#D0D5DD]">·</span>
              <span className="tabular-nums text-[#98A2B3]">{when(row.createdAt)} 요청</span>
            </p>

            {late && (
              <p className="mt-1 text-[12px] font-bold text-[#B42318]">
                방문 예정일이 지났습니다 — 기사가 다녀갔는지 확인해 주세요
              </p>
            )}
          </div>
        </div>

        {/* ---------- 몸 — 업체 앱에 넣을 것 ---------- */}
        <dl className="mx-5 mt-4 space-y-2 rounded-xl bg-[#F8FAFC] px-4 py-3 text-[13.5px]">
          <Field icon={ICON.pin}>
            {row.address || <span className="font-semibold text-[#B42318]">주소가 비어 있습니다</span>}
          </Field>
          <Field icon={ICON.phone}>
            {row.tel ? (
              <a href={`tel:${row.tel.replace(/\D/g, '')}`} className="font-semibold tabular-nums text-[#1279E8]">
                {row.tel}
              </a>
            ) : (
              <span className="text-[#98A2B3]">전화번호 없음</span>
            )}
          </Field>
          {row.memo && <Field icon={ICON.note}>{row.memo}</Field>}
          {/* ★ 물건이 갈 곳 — 업체 앱의 도착지입니다. 우리가 받는 것이면 적지 않습니다 */}
          {row.labOrgId !== viewerOrgId && (
            <div className="border-t border-dashed border-[#DDE2EA] pt-2">
              <Field icon={ICON.arrow}>
                {row.destName ? (
                  <>
                    <b className="font-bold text-[#101828]">{row.destName}</b>
                    {row.destAddress ? (
                      ` · ${row.destAddress}`
                    ) : (
                      <span className="font-semibold text-[#B42318]"> · 주소가 비어 있습니다</span>
                    )}
                    {row.destTel && <span className="tabular-nums text-[#667085]"> · {row.destTel}</span>}
                  </>
                ) : (
                  <span className="font-semibold text-[#B42318]">받는 곳이 아직 정해지지 않았습니다</span>
                )}
              </Field>
            </div>
          )}
        </dl>

        {same > 1 && (
          <p className="mx-5 mt-2.5 flex items-center gap-2 rounded-lg bg-[#FFF8EB] px-3 py-2 text-[12.5px] font-semibold text-[#B25E09]">
            <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[#F79009] text-[10px] font-extrabold text-white">
              {same}
            </span>
            이 치과에 대기 중인 수거가 {same}건입니다 — 한 번에 불러도 되는지 확인해 주세요.
          </p>
        )}

        {/* ---------- 꼬리 — 단추, 또는 거절 사유 ---------- */}
        {rejecting ? (
          <div className="mt-4 border-t border-[#F0D5D2] bg-[#FFFBFA] px-5 py-4">
            <p className="text-[13.5px] font-bold text-[#912018]">이 요청을 거절할까요?</p>
            <p className="mt-0.5 text-[12px] text-[#B4544B]">까닭은 치과의 알림에 그대로 적힙니다.</p>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {PICKUP_REJECT_REASONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => setReason(text)}
                  className={
                    'rounded-full border px-3 py-1 text-[12.5px] transition-colors ' +
                    (reason === text
                      ? 'border-[#D92D20] bg-[#D92D20] font-bold text-white'
                      : 'border-[#E9C9C5] bg-white text-[#7A271A] hover:border-[#D92D20]')
                  }
                >
                  {text}
                </button>
              ))}
            </div>

            <input
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, PICKUP_REJECT_MAX))}
              placeholder="직접 적기"
              className="mt-2.5 h-10 w-full rounded-lg border border-[#E9C9C5] bg-white px-3 text-[13.5px] outline-none focus:border-[#D92D20]"
            />

            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectId(null)}
                className="h-10 rounded-lg px-4 text-[13.5px] font-semibold text-[#667085] hover:text-[#101828]"
              >
                돌아가기
              </button>
              <button
                type="button"
                disabled={busy || !reason.trim()}
                onClick={() => sendReject(row.id)}
                className="h-10 rounded-lg bg-[#D92D20] px-5 text-[13.5px] font-bold text-white hover:bg-[#B42318] disabled:opacity-40"
              >
                {busy ? '보내는 중…' : '거절 보내기'}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#F0F2F5] px-5 py-3.5">
            <button
              type="button"
              onClick={() => copy(row)}
              className={
                'inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-[13.5px] font-semibold transition-colors ' +
                (copiedId === row.id
                  ? 'border-[#12B76A] bg-[#ECFDF3] text-[#067647]'
                  : 'border-[#D0D5DD] text-[#344054] hover:border-[#1279E8] hover:text-[#1279E8]')
              }
            >
              {copiedId === row.id ? ICON.check : ICON.copy}
              {copiedId === row.id ? '복사했습니다' : '주소·전화 복사'}
            </button>

            {canBookPickup(viewer) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(row.id, () => submitPickupBooked(row.id, true))}
                className="h-10 rounded-lg bg-[#1279E8] px-4 text-[13.5px] font-bold text-white shadow-[0_1px_2px_rgba(18,121,232,0.3)] hover:bg-[#0F6BD0] disabled:opacity-50"
              >
                {busy ? '처리 중…' : '업체 신청함'}
              </button>
            )}

            {canUnbookPickup(viewer) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(row.id, () => submitPickupBooked(row.id, false))}
                className="h-10 rounded-lg px-2.5 text-[13px] font-semibold text-[#667085] hover:text-[#101828] disabled:opacity-50"
              >
                신청 표시 되돌리기
              </button>
            )}

            <span className="ml-auto flex items-center gap-1">
              {/* ★ 거절은 치과가 직접 낸 요청에만 — 주문에 딸린 수거는 제작 잠금이 걸려 있습니다 */}
              {canReject && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openReject(row.id)}
                  className="h-10 rounded-lg px-3 text-[13.5px] font-semibold text-[#B42318] hover:bg-[#FEF3F2] disabled:opacity-50"
                >
                  거절
                </button>
              )}

              {/* ★ 수거완료는 물건을 받은 쪽만 — 주문 없이 낸 수거와 자사 제작은 센터가 받습니다 */}
              {canComplete && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(row.id, () => submitPickupComplete(row.id))}
                  className="h-10 rounded-lg border border-[#ABEFC6] bg-white px-3.5 text-[13.5px] font-bold text-[#067647] hover:bg-[#ECFDF3] disabled:opacity-50"
                >
                  수거완료
                </button>
              )}
            </span>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-8">
      {error && <p className="rounded-xl bg-[#FEF3F2] px-4 py-3 text-[13.5px] font-semibold text-[#B42318]">{error}</p>}

      <section>
        <SectionTitle count={toBook.length} tone="warm">
          업체를 불러야 할 곳
        </SectionTitle>
        {toBook.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-[#D0D5DD] px-5 py-12 text-center text-[14px] text-[#98A2B3]">
            부를 곳이 없습니다.
          </p>
        ) : (
          <ul className="mt-3 grid items-start gap-4 lg:grid-cols-2">{toBook.map(card)}</ul>
        )}
      </section>

      {booked.length > 0 && (
        <section>
          <SectionTitle count={booked.length} tone="cool">
            업체를 부른 곳 — 물건을 기다리는 중
          </SectionTitle>
          <ul className="mt-3 grid items-start gap-4 lg:grid-cols-2">{booked.map(card)}</ul>
        </section>
      )}
    </div>
  );
}

// ---------- 조각들 ----------

/** 방문 예정일 — 달력 한 장. 업체 앱에 넣을 날짜라 카드에서 가장 먼저 보이게 둡니다 */
function DateTile({ date, late, muted }: { date: string; late: boolean; muted: boolean }) {
  const tone = late
    ? { top: 'bg-[#D92D20]', ring: 'border-[#F4C7C3]', day: 'text-[#B42318]' }
    : muted
      ? { top: 'bg-[#98A2B3]', ring: 'border-[#E4E7EC]', day: 'text-[#475467]' }
      : { top: 'bg-[#1279E8]', ring: 'border-[#CFE0FA]', day: 'text-[#101828]' };

  return (
    <div
      title={`방문 예정 ${pickupVisitLabel(date)}`}
      className={`w-[58px] shrink-0 overflow-hidden rounded-xl border bg-white text-center ${tone.ring}`}
    >
      <p className={`py-[3px] text-[10.5px] font-bold tracking-[0.02em] text-white ${tone.top}`}>
        {Number(date.slice(5, 7))}월 방문
      </p>
      <p className={`pt-1 text-[22px] font-extrabold leading-none tracking-[-0.03em] tabular-nums ${tone.day}`}>
        {Number(date.slice(8, 10))}
      </p>
      <p className="pb-1.5 pt-0.5 text-[10.5px] font-semibold text-[#667085]">
        {WEEKDAY_LABEL[getWeekday(date)]} · 오전
      </p>
    </div>
  );
}

function SectionTitle({ children, count, tone }: { children: React.ReactNode; count: number; tone: 'warm' | 'cool' }) {
  return (
    <h2 className="flex items-center gap-2 text-[15px] font-extrabold tracking-[-0.02em] text-[#101828]">
      {children}
      <span
        className={
          'grid h-[22px] min-w-[22px] place-items-center rounded-full px-1.5 text-[12px] font-extrabold tabular-nums ' +
          (tone === 'warm' && count > 0 ? 'bg-[#F79009] text-white' : 'bg-[#EEF1F5] text-[#667085]')
        }
      >
        {count}
      </span>
    </h2>
  );
}

function Field({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <dt className="mt-[3px] shrink-0 text-[#98A2B3]">{icon}</dt>
      <dd className="min-w-0 flex-1 leading-[1.5] text-[#344054]">{children}</dd>
    </div>
  );
}

const svg = (path: React.ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

const ICON = {
  pin: svg(
    <>
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>,
  ),
  phone: svg(<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />),
  note: svg(<path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.6A8 8 0 1 1 21 12z" />),
  arrow: svg(
    <>
      <path d="M4 12h15" />
      <path d="m13 6 6 6-6 6" />
    </>,
  ),
  copy: svg(
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>,
  ),
  check: svg(<path d="m5 12 5 5 9-10" />),
};
