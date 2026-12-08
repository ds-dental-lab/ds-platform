// =========================================================
// 놓을 위치: src/app/(mobile)/m/flowtemp/page.tsx
//
// 센터 관리자 폰 — FlowTemp (사용자 요청 2026-12-08, "디자인센터 핸드폰으로도 FlowTemp 볼 수 있게").
//
// ★ 관리자만. PC 화면(/design/flowtemp)과 **같은 저장소·같은 규칙**을 씁니다 —
//   멈춘 것·도는 것을 가르는 법, 색, 때 적는 법이 전부 같은 곳에서 옵니다.
// ★ 폰에서는 **보기만** 합니다. 설계 파일 받기·목록에서 지우기는 PC 에서 합니다.
//   밖에서 폰을 드는 까닭은 "지금 멈춘 게 있나, 누가 손써야 하나" 하나입니다.
// ★ 순서 — 멈춘 것 → 도는 것 → 치과 PC → 오늘 다 나온 것 → 지난 것. 손써야 할 것이 맨 위.
// ★ 저절로 다시 그립니다 (도는 것·멈춘 것이 있으면 30초, 없으면 2분).
// =========================================================

import Link from 'next/link';
import { requireManagerSector } from '@/server/policies/session';
import { flowBoard, FLOW_BOARD_DAYS } from '@/server/repositories/flowtemp-board';
import { listDevices } from '@/server/repositories/device-health';
import { deviceRole, deviceState, stateLabel } from '@/server/domain/device-health';
import {
  creditsTone,
  elapsedMinutes,
  FLOW_SHOWS,
  flowList,
  flowResult,
  flowView,
  minutesLabel,
  parseShow,
  sortFlow,
  tickSeconds,
  type FlowView,
} from '@/server/domain/flowtemp-board';
import TickRefresh from '@/components/layout/TickRefresh';
import { CHIP, HAND, CREDIT, DOT, clock, ago } from '@/components/flowtemp/look';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'FlowTemp' };

function Tile({ label, value, note, ink = 'var(--ink)' }: { label: string; value: string; note: string; ink?: string }) {
  return (
    <div className="rounded-2xl bg-white px-4 py-3 shadow-[0_1px_2px_rgba(22,50,79,0.06)]">
      <p className="text-[12px] font-semibold text-[var(--muted)]">{label}</p>
      <p className="mt-0.5 text-[19px] font-extrabold tracking-[-0.3px] tabular-nums" style={{ color: ink }}>
        {value}
      </p>
      <p className="mt-0.5 break-keep text-[12px] leading-snug text-[var(--muted)]">{note}</p>
    </div>
  );
}

/** 멈춘 것·도는 것·오늘 나온 것 — 한 건이 카드 하나 */
function JobCard({ r, now }: { r: FlowView; now: number }) {
  const chip = CHIP[r.board.tone];
  const open = r.bucket === 'trouble' || r.bucket === 'running';
  const times: string[] = [];
  if (open) times.push(`주문 뒤 ${minutesLabel(elapsedMinutes(r, now))}`);
  else if (r.spans.total !== null) times.push(`주문부터 ${minutesLabel(r.spans.total)}`);
  if (r.reprints > 0) times.push(`다시 뽑기 ${r.reprints}번`);
  if (r.pauses > 0) times.push(`출력 멈춤 ${r.pauses}번`);
  if (r.designTries > 0) times.push(`설계 다시 걸기 ${r.designTries}번`);

  return (
    <li>
      <Link
        href={`/m/orders/${r.orderId}`}
        className="block rounded-2xl border bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(22,50,79,0.06)] active:bg-[#F7FAFC]"
        style={{ borderColor: r.bucket === 'trouble' ? '#E9B4AE' : 'transparent' }}
      >
        <div className="flex items-start gap-2">
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[16px] font-bold text-[var(--ink)]">{r.clinicName}</b>
            <span className="mt-0.5 block truncate text-[13px] text-[var(--muted)]">
              {r.patientLabel} · {r.teeth.length ? r.teeth.join(', ') : '치식 없음'}
            </span>
          </span>
          <span
            className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold"
            style={{ background: chip.bg, color: chip.ink }}
          >
            {r.board.status}
            {r.board.percent !== null && r.job.step === 'printing' ? ` ${r.board.percent}%` : ''}
          </span>
        </div>

        {/* 누가 손써야 하나 — 멈춘 것에서 제일 먼저 읽을 줄 */}
        {r.hand ? (
          <p className="mt-2">
            <span
              className="inline-block rounded-full px-2.5 py-0.5 text-[12px] font-bold"
              style={{ background: HAND[r.hand].bg, color: HAND[r.hand].ink }}
            >
              {HAND[r.hand].label}
            </span>
          </p>
        ) : null}

        {open ? <p className="mt-1.5 break-keep text-[13px] leading-[1.5] text-[#4A5567]">{r.board.detail}</p> : null}
        {open && r.job.designNote ? (
          <p className="mt-1 break-keep text-[12.5px] leading-[1.5] text-[var(--muted)]">일꾼의 말: {r.job.designNote}</p>
        ) : null}

        <p className="mt-2 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] tabular-nums text-[var(--muted)]">
          <span>{clock(r.createdAt)} 주문</span>
          {times.map((t) => (
            <span key={t}>{t}</span>
          ))}
          <span className="ml-auto font-semibold text-[#1279E8]">{r.orderNo}</span>
        </p>
      </Link>
    </li>
  );
}

function Section({ title, ink, rows, now }: { title: string; ink: string; rows: FlowView[]; now: number }) {
  if (rows.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-[13px] font-bold" style={{ color: ink }}>
        {title} {rows.length}
      </h2>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <JobCard key={r.orderId} r={r} now={now} />
        ))}
      </ul>
    </section>
  );
}

export default async function MobileFlowTempPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  const show = parseShow((await searchParams).show);
  const session = await requireManagerSector('design_center');
  const [board, devices] = await Promise.all([flowBoard(session.orgId as string), listDevices()]);

  const back = (
    <Link href="/m" className="inline-flex items-center gap-1.5 text-[14px] text-[var(--muted)]">
      <span aria-hidden="true">&#8249;</span> 처리할 일
    </Link>
  );

  if (!board.ok) {
    return (
      <main className="mx-auto min-h-screen max-w-[480px] px-5 pb-10 pt-5">
        {back}
        <h1 className="mt-4 text-[23px] font-extrabold tracking-[-0.4px] text-[var(--ink)]">FlowTemp</h1>
        {/* ★ 못 읽은 것을 '도는 것이 없다' 로 보이게 하지 않습니다 */}
        <p role="alert" className="mt-4 rounded-xl bg-[#FDECEA] px-4 py-3 text-[13px] font-semibold text-[#B02A22]">
          작업 줄을 읽지 못했습니다. 잠시 뒤 다시 열어 주세요. ({board.error})
        </p>
      </main>
    );
  }

  const now = board.now;
  const rows = sortFlow(board.jobs.map((j) => flowView(j, now)));
  const trouble = rows.filter((r) => r.bucket === 'trouble');
  const running = rows.filter((r) => r.bucket === 'running');
  const finished = rows.filter((r) => r.bucket === 'finished');

  const dayStart = new Date(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(now)) + 'T00:00:00+09:00',
  ).getTime();
  const finishedToday = finished.filter((r) => new Date(r.job.finishedAt ?? r.createdAt).getTime() >= dayStart);
  const list = flowList(rows, show);

  const withRole = devices.map((d) => {
    const role = deviceRole(d);
    return { ...d, role, state: deviceState({ ...d, role }, now) };
  });
  const server = withRole.find((d) => d.role === 'server') ?? null;
  const clinicPcs = withRole.filter(
    (d) => d.role === 'clinic' && d.status.printer?.kind && d.status.printer.kind !== 'mock',
  );

  const credits = server?.status.credits;
  const tone = creditsTone(credits);
  const tick = tickSeconds(rows);

  return (
    <main className="mx-auto min-h-screen max-w-[480px] px-5 pb-10 pt-5">
      {/* ★ key — 간격이 바뀌면 시계를 새로 겁니다 */}
      <TickRefresh key={tick} everySec={tick} />
      {back}

      <h1 className="mt-4 text-[23px] font-extrabold tracking-[-0.4px] text-[var(--ink)]">FlowTemp</h1>
      <p className="mt-1.5 text-[13px] text-[var(--muted)]">
        {trouble.length === 0 ? '멈춘 건이 없습니다' : `멈춘 건 ${trouble.length}건을 봐 주세요`} ·{' '}
        {tick < 60 ? `${tick}초` : `${tick / 60}분`}마다 새로 읽습니다
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2.5">
        <Tile
          label="지금"
          value={`멈춤 ${trouble.length} · 도는 것 ${running.length}`}
          note={`오늘 다 나온 것 ${finishedToday.length}건`}
          ink={trouble.length ? '#A32F2F' : 'var(--ink)'}
        />
        <Tile
          label="남은 내보내기"
          value={typeof credits === 'number' ? `${credits}건` : '아직 모름'}
          note={CREDIT[tone].note}
          ink={CREDIT[tone].ink === '#1A2130' ? 'var(--ink)' : CREDIT[tone].ink}
        />
        <div className="col-span-2">
          <Tile
            label="서버 PC"
            value={server ? server.status.doing ?? '대기' : '연결 안 됨'}
            note={
              server
                ? `설계 창 ${server.status.dentbird ?? '모름'} · ${ago(server.heartbeatAt ?? server.lastSeenAt, now)}`
                : '설계 PC 가 연결되어 있지 않습니다'
            }
            ink={server && server.state !== 'ok' ? '#A32F2F' : 'var(--ink)'}
          />
        </div>
      </div>

      <Section title="멈춘 것" ink="#A32F2F" rows={trouble} now={now} />
      <Section title="도는 것" ink="#1257B8" rows={running} now={now} />

      {trouble.length === 0 && running.length === 0 ? (
        <p className="mt-6 rounded-2xl bg-white p-6 text-center text-[13.5px] text-[#9FB0C0] shadow-[0_1px_2px_rgba(22,50,79,0.06)]">
          지금 도는 임시치아가 없습니다.
        </p>
      ) : null}

      {clinicPcs.length ? (
        <section className="mt-6">
          <h2 className="mb-2 text-[13px] font-bold text-[#5B6577]">치과 PC 와 프린터 {clinicPcs.length}</h2>
          <ul className="space-y-2">
            {clinicPcs.map((d) => (
              <li
                key={d.id}
                className="flex items-center gap-2.5 rounded-2xl bg-white px-4 py-3 shadow-[0_1px_2px_rgba(22,50,79,0.06)]"
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[d.state] }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[14.5px] font-bold text-[var(--ink)]">{d.orgName}</b>
                  <span className="block text-[12.5px] text-[var(--muted)]">
                    {stateLabel(d.state).split(' — ')[0]} · {ago(d.heartbeatAt ?? d.lastSeenAt, now)}
                  </span>
                </span>
                <span
                  className="shrink-0 text-[12.5px] font-semibold"
                  style={{ color: d.status.printer?.ok === false ? '#A32F2F' : 'var(--muted)' }}
                >
                  {d.status.printer?.ok === false ? '프린터 연결 안 됨' : '프린터 연결됨'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Section title="오늘 다 나온 것" ink="#0E6B49" rows={finishedToday} now={now} />

      {/*
        ★ 지난 것 — PC 의 표를 폰에서는 줄 목록으로. 고른 것은 주소(?show=)에 남아
          저절로 새로 읽어도 풀리지 않습니다.
      */}
      <section id="list" className="mt-7">
        <h2 className="text-[13px] font-bold text-[#5B6577]">
          임시치아 목록 · 최근 {FLOW_BOARD_DAYS}일 {list.length}건
        </h2>
        <nav className="mt-2 flex gap-1.5 overflow-x-auto" aria-label="목록에서 고르기">
          {FLOW_SHOWS.map((f) => {
            const on = f.key === show;
            return (
              <Link
                key={f.key}
                href={f.key === 'all' ? '/m/flowtemp#list' : `/m/flowtemp?show=${f.key}#list`}
                scroll={false}
                aria-current={on ? 'true' : undefined}
                className={
                  'h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold leading-9 ' +
                  (on ? 'bg-[var(--ink)] text-white' : 'bg-white text-[#4A5567]')
                }
              >
                {f.label}
              </Link>
            );
          })}
        </nav>

        {list.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-white p-6 text-center text-[13.5px] text-[#9FB0C0]">
            여기에 해당하는 임시치아가 없습니다.
          </p>
        ) : (
          <ul className="mt-3 overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(22,50,79,0.06)]">
            {list.map((r, i) => {
              const chip = CHIP[r.board.tone];
              const took =
                r.bucket === 'finished'
                  ? r.spans.total !== null
                    ? minutesLabel(r.spans.total)
                    : r.spans.print !== null
                      ? `출력 ${minutesLabel(r.spans.print)}`
                      : ''
                  : r.bucket === 'closed'
                    ? ''
                    : `${minutesLabel(elapsedMinutes(r, now))}째`;
              return (
                <li key={r.orderId} className={i > 0 ? 'border-t border-[#EEF1F5]' : ''}>
                  <Link href={`/m/orders/${r.orderId}`} className="flex items-center gap-2.5 px-4 py-3 active:bg-[#F7FAFC]">
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-[14.5px] font-bold text-[var(--ink)]">
                        {r.clinicName}
                        <span className="ml-1.5 font-normal text-[var(--muted)]">{r.patientLabel}</span>
                      </b>
                      <span className="mt-0.5 block truncate text-[12px] tabular-nums text-[var(--muted)]">
                        {clock(r.createdAt)} · {r.teeth.length ? r.teeth.join(', ') : '치식 없음'}
                        {took ? ` · ${took}` : ''}
                      </span>
                    </span>
                    <span
                      className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold"
                      style={{ background: chip.bg, color: chip.ink }}
                    >
                      {flowResult(r)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="mt-8 text-center text-[12.5px] leading-[1.6] text-[#9FB0C0]">
        설계 파일 받기와 목록 정리는 전체 화면에서 합니다
        <br />
        <Link href="/design/flowtemp" className="underline underline-offset-4">
          전체 화면으로 보기
        </Link>
      </p>
    </main>
  );
}
