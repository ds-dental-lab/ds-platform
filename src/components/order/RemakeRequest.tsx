// =========================================================
// 놓을 위치: src/components/order/RemakeRequest.tsx
//
// 리메이크 요청. (설계서 §2.1 C-3, Q-12, Q-15 · 사용자가 준 화면)
//
// 세 칸으로 묻습니다.
//   ① 다시 만들 치식   원주문 치아만 켜지는 치식도
//   ② 요청시한        일반 주문과 같은 규칙, 신청일 기준으로 다시 잡습니다
//   ③ 스캔 데이터      이전 것 그대로 / 새로 촬영 (Q-12)
//
// ★ 치식도로 고릅니다. 목록 체크박스가 아니라.
//   원장은 입 안 위치로 기억합니다 — '45번' 이라는 글자보다
//   아래턱 왼쪽 어디쯤이라는 그림이 먼저 떠오릅니다.
//
// ★ 고른 치아는 보철과 쉐이드를 바꿀 수 있습니다.
//   같은 걸 다시 만드는 게 대부분이지만, 색이 안 맞아 다시 만드는 경우
//   쉐이드를 바꿔야 하고, 재료를 올려 다시 만드는 경우도 있습니다.
//   안 건드리면 '그대로' 로 두어 원주문 값이 그대로 넘어갑니다.
//
// ★ 보철을 바꾸면 차액이 생깁니다.
//   리메이크 자체는 청구되지 않지만(is_billable=false), 사양을 올리면
//   그 차이는 받아야 합니다. 지금은 단가표가 없어 금액을 셈하지 못하고,
//   바뀐 사실만 주문서에 남겨 둡니다 — 원주문 항목과 견주면 뽑힙니다.
// =========================================================

'use client';

import { useState, useTransition } from 'react';
import { REMAKE_HELP } from '@/server/domain/order-status';
import { useRouter } from 'next/navigation';
import { submitRemake } from '@/server/actions/remake';
import { uploadOrderFiles } from '@/lib/upload';
import UploadToast, { type UploadState } from '@/components/order/UploadToast';
import ScanDropZone from '@/components/order/ScanDropZone';
import ShadeDialog from '@/components/order/ShadeDialog';
import DueDayTiles from '@/components/order/DueDayTiles';
import type { HolidayMap } from '@/server/domain/holiday';
import ToothPickRow from '@/components/dental/ToothChart/ToothPickRow';
import { getMaterials, type ProsthesisCatalog, changeOptions, specLabel } from '@/server/domain/prosthesis';
import { formatShade, type ToothShade, type ShadeSystemCode } from '@/server/domain/shade';
import {
  canRequestRemakeAsAny,
  type OrderStatus,
  type Sector,
} from '@/server/domain/order-status';
import type { OrderDetailItem, OrderDetailFile } from '@/server/repositories/order';
import type { IsoDate } from '@/server/domain/week';

/** 치아 하나의 '바꿀 것'. 비어 있으면 그대로 갑니다 */
interface Draft {
  typeCode?: string;
  materialCode?: string;
  shadeSystem?: ShadeSystemCode;
  shade?: ToothShade;
}

export interface RemakeRequestProps {
  orderId: string;
  status: OrderStatus;
  items: OrderDetailItem[];
  scanFiles: OrderDetailFile[];
  today: IsoDate;
  defaultDue: IsoDate;
  /** 쉬는 날. 요청시한 달력이 이걸로 막습니다 */
  holidays?: HolidayMap;
  prosthesisCatalog: ProsthesisCatalog;
  /** 이 주문에서 내가 맡은 자리들. 치과와 디자인센터가 넣습니다 */
  roles: Sector[];
  /** 만든 뒤 어디로 갈지 */
  basePath?: string;
  /** 창을 연 채로 시작합니다 — 수거 요청 창에서 주문을 골라 들어왔을 때 (?remake=1) */
  autoOpen?: boolean;
}

export default function RemakeRequest({
  orderId,
  status,
  items,
  scanFiles,
  today,
  defaultDue,
  holidays = {},
  prosthesisCatalog,
  roles,
  basePath = '/clinic/orders',
  autoOpen = false,
}: RemakeRequestProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');

  const [open, setOpen] = useState(autoOpen);
  // ★ 연 채로 시작하면 단추를 눌렀을 때와 같은 첫 값이어야 합니다 (openDialog 와 같음)
  const [picked, setPicked] = useState<number[]>(() =>
    autoOpen ? items.filter((i) => !i.is_pontic).map((i) => i.tooth_number) : [],
  );
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [dueDate, setDueDate] = useState<IsoDate>(defaultDue);
  const [scanMode, setScanMode] = useState<'reuse' | 'new'>(scanFiles.length > 0 ? 'reuse' : 'new');
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [notes, setNotes] = useState('');
  const [shadeFor, setShadeFor] = useState<OrderDetailItem | null>(null);
  /** 오른쪽 위 업로드 알림 */
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [error, setError] = useState('');

  if (!canRequestRemakeAsAny(status, roles)) return null;

  const busy = saving || pending;

  // 폰틱은 따로 만드는 물건이 아니라 지대치에 붙어 갑니다 — 고르는 대상에서 뺍니다
  const pickable = items.filter((i) => !i.is_pontic);
  const availableTeeth = pickable.map((i) => i.tooth_number);
  const chosen = pickable.filter((i) => picked.includes(i.tooth_number));

  const hasFiles = scanMode === 'reuse' ? scanFiles.length > 0 : newFiles.length > 0;
  const ready = chosen.length > 0 && notes.trim().length > 0 && hasFiles;

  /** 보철을 바꾼 치아가 있는가 — 차액 안내를 띄울지 정합니다 */
  const specChanged = chosen.some((item) => {
    const d = drafts[item.id];
    return d?.typeCode || d?.materialCode;
  });

  function openDialog() {
    setPicked(availableTeeth);      // 전부 다시 만드는 쪽이 흔합니다
    setDrafts({});
    setDueDate(defaultDue);
    setScanMode(scanFiles.length > 0 ? 'reuse' : 'new');
    setNewFiles([]);
    setNotes('');
    setError('');
    setOpen(true);
  }

  function toggleTooth(tooth: number) {
    setPicked((prev) =>
      prev.includes(tooth) ? prev.filter((t) => t !== tooth) : [...prev, tooth],
    );
  }

  function patch(itemId: string, next: Draft) {
    setDrafts((prev) => ({ ...prev, [itemId]: { ...prev[itemId], ...next } }));
  }

  async function handleSubmit() {
    setError('');
    setSaving(true);

    const changes = chosen
      .map((item) => {
        const d = drafts[item.id];
        if (!d) return null;

        return {
          itemId: item.id,
          typeCode: d.typeCode,
          materialCode: d.materialCode,
          shadeSystem: d.shadeSystem,
          ...(d.shade
            ? { shadeCervical: d.shade.cervical, shadeIncisal: d.shade.incisal }
            : {}),
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);

    const result = await submitRemake({
      orderId,
      itemIds: chosen.map((i) => i.id),
      changes,
      dueDate,
      notes,
      reuseFileIds: scanMode === 'reuse' ? scanFiles.map((f) => f.id) : [],
      willUploadNew: scanMode === 'new' && newFiles.length > 0,
    });

    if (!result.ok) {
      setSaving(false);
      setError(result.error);
      return;
    }

    if (scanMode === 'new' && newFiles.length > 0) {
      setProgress('파일 올리는 중…');

      const upload = await uploadOrderFiles(result.orderId, newFiles, (progress) =>
        setUpload({ phase: 'uploading', progress }),
      );

      setProgress('');
      setUpload(
        upload.ok
          ? { phase: 'done', total: newFiles.length }
          : { phase: 'failed', total: newFiles.length, failed: upload.failed, failures: upload.failures },
      );

      if (!upload.ok) {
        setSaving(false);
        setError(
          `리메이크(${result.orderNo})는 만들어졌습니다. 다만 파일 ${upload.failed.length}개를 올리지 못했습니다. 새 주문에서 다시 올려 주세요.`,
        );
        return;
      }
    }

    setSaving(false);
    setOpen(false);

    startTransition(() => {
      router.push(`${basePath}/${result.orderId}`);
      router.refresh();
    });
  }

  return (
    <>
      <UploadToast state={upload} onClose={() => setUpload(null)} />

      <button
        type="button"
        onClick={openDialog}
        title={`${REMAKE_HELP.title} — ${REMAKE_HELP.line} ${REMAKE_HELP.examples}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-[#DDE2EA] px-4 py-2.5 text-[13.5px] font-semibold text-[#4A5567] hover:border-[#1279E8] hover:text-[#1279E8]"
      >
        <RemakeIcon />
        리메이크 요청
      </button>

      {open && (
        /* ★ 리페어 창과 같은 모양 (사용자 2026-12-09 — "재제작 창도 같은 모양으로 맞춰").
             머리·꼬리 붙박이, 날짜는 칸, 고른 것은 파랗게 채움, 끝 단추는 폭 가득 하나. */
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={REMAKE_HELP.title}>
          <div className="flex max-h-[min(860px,92vh)] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl bg-white">
            <div className="flex items-center px-6 pb-1 pt-5">
              <h3 className="flex-1 text-[18px] font-extrabold tracking-[-0.03em] text-[#101828]">{REMAKE_HELP.title}</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={busy}
                aria-label="닫기"
                className="-mr-2 grid h-8 w-8 place-items-center rounded-full text-[#98A2B3] hover:bg-[#F2F4F7] hover:text-[#101828]"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M2 2l10 10M12 2 2 12" />
                </svg>
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 pb-5 pt-4">
              {/* ---------- ① 치식 ---------- */}
              <section>
                <SectionTitle hint={chosen.length > 0 ? `${chosen.length}개 선택` : undefined}>다시 만들 치아</SectionTitle>

                <ToothPickRow
                  available={availableTeeth}
                  selected={picked}
                  onToggle={toggleTooth}
                />

                {/* 고른 치아별로 보철·쉐이드 */}
                {chosen.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {chosen.map((item) => {
                      const d = drafts[item.id] ?? {};
                      const typeCode = d.typeCode ?? item.type_code;
                      const materials = getMaterials(prosthesisCatalog, typeCode);
                      const changed = Boolean(d.typeCode || d.materialCode);

                      const shadeText = d.shade
                        ? formatShade(d.shade) || '없음'
                        : formatShade({
                            cervical: item.shade_cervical,
                            incisal: item.shade_incisal,
                          }) || '없음';

                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-end gap-3 rounded-xl bg-[#F7F8FA] px-3.5 py-3"
                        >
                          <span className="grid h-10 w-[46px] shrink-0 place-items-center rounded-lg bg-[#1279E8] text-[15px] font-extrabold tabular-nums text-white">
                            {item.tooth_number}
                          </span>

                          <label className="min-w-[220px] flex-1">
                            <span className="mb-1 block text-[12.5px] font-semibold text-[#98A2B3]">
                              보철
                            </span>
                            <select
                              value={
                                changed ? `${typeCode}|${d.materialCode ?? materials[0]?.code}` : ''
                              }
                              onChange={(e) => {
                                if (!e.target.value) {
                                  setDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[item.id]?.typeCode;
                                    delete next[item.id]?.materialCode;
                                    if (next[item.id] && Object.keys(next[item.id]).length === 0) {
                                      delete next[item.id];
                                    }
                                    return { ...next };
                                  });
                                  return;
                                }
                                const [t, m] = e.target.value.split('|');
                                patch(item.id, { typeCode: t, materialCode: m });
                              }}
                              className="h-10 w-full rounded-lg border border-[#E1E5EB] bg-white px-2.5 text-[14px] outline-none focus:border-[#1279E8]"
                            >
                              {/*
                                ★ '그대로' 옆에 **지금 무엇인지**를 적습니다
                                  (사용자 결정 2026-08-12). 그냥 '그대로' 라고만
                                  두면 그게 무엇인지 위 글자를 다시 읽어야 합니다.
                              */}
                              <option value="">
                                그대로 ({specLabel(prosthesisCatalog, item.type_code, item.material_code)})
                              </option>

                              {/*
                                ★ 지금과 똑같은 것은 목록에 없습니다.
                                  다만 임플란트는 남습니다 — 같은 지르코니아라도
                                  스크류 구멍 유무가 다릅니다 (domain/prosthesis).
                              */}
                              {/*
                                ★ 임플란트가 아니던 치아에는 임플란트를 안 보여 줍니다 (2026-11-30).
                                  이 화면에는 제조사·종류를 넣는 칸이 없어, 고르면 저장에서 막힙니다
                                  (그때 빈 리메이크가 여섯 줄 남았습니다). 서버도 같은 것을 막습니다.
                              */}
                              {changeOptions(prosthesisCatalog, item.type_code, item.material_code)
                                .filter((opt) => opt.typeCode !== 'implant' || item.type_code === 'implant')
                                .map(
                                (opt) => (
                                  <option
                                    key={`${opt.typeCode}|${opt.materialCode}`}
                                    value={`${opt.typeCode}|${opt.materialCode}`}
                                  >
                                    {opt.label}
                                  </option>
                                ),
                              )}
                            </select>
                          </label>

                          <label className="min-w-[180px] flex-1">
                            <span className="mb-1 block text-[12.5px] font-semibold text-[#98A2B3]">
                              쉐이드
                            </span>
                            <button
                              type="button"
                              onClick={() => setShadeFor(item)}
                              className="h-10 w-full rounded-lg border border-[#E1E5EB] bg-white px-2.5 text-left text-[14px] hover:border-[#1279E8]"
                            >
                              {d.shade ? (
                                <b className="font-semibold text-[#1279E8]">{shadeText}</b>
                              ) : (
                                <span className="text-[#4A5567]">그대로 ({shadeText})</span>
                              )}
                            </button>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ★ 사양을 올리면 리메이크라도 그 차이는 받습니다 */}
                {specChanged && (
                  <p className="mt-2.5 rounded-lg bg-[#FFFAEB] px-3.5 py-2.5 text-[13px] text-[#93570B]">
                    보철을 바꾸면 원래 주문과의 <b>차액이 청구</b>됩니다. 리메이크 자체는 청구되지
                    않습니다.
                  </p>
                )}
              </section>

              {/* ---------- ② 요청시한 ---------- */}
              <section>
                {/* 일반 주문과 같은 기준 — 고를 수 없는 날은 칸이 없습니다 */}
                <DueDayTiles value={dueDate} today={today} holidays={holidays} onChange={setDueDate} />
              </section>

              {/* ---------- ③ 스캔 데이터 ---------- */}
              <section>
                <SectionTitle>스캔 데이터</SectionTitle>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <ScanCard
                    on={scanMode === 'reuse'}
                    disabled={scanFiles.length === 0}
                    onClick={() => setScanMode('reuse')}
                    title="이전 스캔 그대로"
                    desc={
                      scanFiles.length > 0
                        ? `파일 ${scanFiles.length}개`
                        : '원래 주문에 스캔이 없습니다'
                    }
                  />

                  <ScanCard
                    on={scanMode === 'new'}
                    onClick={() => setScanMode('new')}
                    title="새로 촬영"
                    desc="파일을 올립니다"
                  />
                </div>

                {scanMode === 'new' && (
                  <div className="mt-3">
                    <ScanDropZone files={newFiles} onChange={setNewFiles} disabled={busy} />
                  </div>
                )}

              </section>

              {/* ---------- 사유 ---------- */}
              <section>
                <SectionTitle>다시 만드는 이유</SectionTitle>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="예) 컨택이 강해 들어가지 않습니다"
                  className="w-full resize-none rounded-xl bg-[#F2F4F7] px-3.5 py-2.5 text-[14px] outline-none placeholder:text-[#98A2B3] focus:bg-white focus:shadow-[inset_0_0_0_1.5px_#1279E8]"
                />
              </section>

            </div>

            {/* ---------- 꼬리 — 늘 보입니다 ---------- */}
            <div className="border-t border-[#F0F2F5] px-6 pb-5 pt-3.5">
              {progress && <p className="mb-2.5 text-center text-[13px] text-[#1279E8]">{progress}</p>}
              {error && <p className="mb-2.5 rounded-lg bg-[#FEF3F2] px-3 py-2 text-[13px] text-[#B42318]">{error}</p>}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={busy || !ready}
                className="h-12 w-full rounded-xl bg-[#1279E8] text-[15px] font-bold text-white hover:bg-[#0F6BD0] disabled:bg-[#E4E7EC] disabled:text-[#98A2B3]"
              >
                {busy
                  ? '접수하는 중…'
                  : chosen.length === 0
                    ? '다시 만들 치아를 골라 주세요'
                    : !hasFiles
                      ? '스캔을 올리거나 이전 스캔을 골라 주세요'
                      : notes.trim().length === 0
                        ? '다시 만드는 이유를 적어 주세요'
                        : '재제작 요청'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 쉐이드 변경 — 주문등록과 같은 창을 씁니다 */}
      {shadeFor && (
        <ShadeDialog
          title={`${shadeFor.tooth_number}번 쉐이드 변경`}
          keepLabel="그대로 두기"
          system={
            (drafts[shadeFor.id]?.shadeSystem ??
              shadeFor.shade_system ??
              'vita_classic') as ShadeSystemCode
          }
          shade={
            drafts[shadeFor.id]?.shade ?? {
              cervical: shadeFor.shade_cervical,
              incisal: shadeFor.shade_incisal,
            }
          }
          onApply={(sys, next) => patch(shadeFor.id, { shadeSystem: sys, shade: next })}
          onClose={() => setShadeFor(null)}
        />
      )}
    </>
  );
}

// ---------- 조각들 ----------

function SectionTitle({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <p className="mb-2.5 flex items-baseline justify-between">
      <span className="text-[13.5px] font-bold text-[#101828]">{children}</span>
      {hint && <span className="text-[12px] text-[#98A2B3]">{hint}</span>}
    </p>
  );
}

function ScanCard({
  on,
  disabled,
  onClick,
  title,
  desc,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  title: string;
  desc: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      disabled={disabled}
      className={
        'rounded-xl px-4 py-3.5 text-left transition-colors ' +
        (disabled
          ? 'cursor-not-allowed bg-[#F7F8FA] text-[#98A2B3]'
          : on
            ? 'bg-[#1279E8] text-white'
            : 'bg-[#F2F4F7] text-[#101828] hover:bg-[#E7EAEF]')
      }
    >
      <b className="block text-[14.5px] font-bold">{title}</b>
      <span className={'mt-0.5 block text-[12.5px] ' + (on && !disabled ? 'text-white/80' : 'text-[#98A2B3]')}>{desc}</span>
    </button>
  );
}

function RemakeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6.4h8a3.4 3.4 0 0 1 0 6.8H5.4" />
      <path d="M5.6 3.8 3 6.4l2.6 2.6" />
    </svg>
  );
}
