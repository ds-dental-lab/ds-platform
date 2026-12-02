// =========================================================
// 놓을 위치: src/app/design/flowtemp/page.tsx
//
// FlowTemp 화면 — 임시치아가 지금 어떻게 돌고 있는지 (사용자 요청 2026-12-02).
//
// ★ 센터 관리자만 봅니다. 직원·치과·기공소에는 메뉴도 주소도 안 열립니다(404).
// ★ 저절로 다시 그립니다 — 도는 것·멈춘 것이 있으면 30초, 없으면 2분 (domain 의 tickSeconds).
// ★ 여기서는 **보기만** 합니다. 다시 걸기·그만두기는 주문 상세에 있고, 주문번호를 누르면 갑니다.
//   같은 단추가 두 군데 있으면 한쪽만 고쳐져 어긋납니다.
// ★ 묶음 순서 — 멈춘 것 → 도는 것 → 끝난 것. 손써야 할 것이 맨 위입니다.
// =========================================================

import Link from 'next/link';
import { requireManagerSector } from '@/server/policies/session';
import { flowBoard, FLOW_BOARD_DAYS } from '@/server/repositories/flowtemp-board';
import { listDevices } from '@/server/repositories/device-health';
import { deviceRole, deviceState, stateLabel, CREDITS_LOW, type DeviceState } from '@/server/domain/device-health';
import {
  clinicTally,
  creditsTone,
  canHideFlow,
  elapsedMinutes,
  FLOW_SHOWS,
  flowList,
  flowResult,
  parseShow,
  flowView,
  minutesLabel,
  sortFlow,
  tickSeconds,
  type CreditsTone,
  type FlowHand,
  type FlowView,
} from '@/server/domain/flowtemp-board';
import type { BoardTone } from '@/server/domain/auto-print';
import TickRefresh from '@/components/layout/TickRefresh';
import FlowTempTabs from '@/components/flowtemp/FlowTempTabs';
import FlowRowActions from '@/components/flowtemp/FlowRowActions';

export const dynamic = 'force-dynamic';

const CHIP: Record<BoardTone, { bg: string; ink: string }> = {
  error: { bg: '#FDECEA', ink: '#A32F2F' },
  action: { bg: '#FFF6E5', ink: '#8A5A12' },
  delay: { bg: '#FFF6E5', ink: '#8A5A12' },
  progress: { bg: '#EAF2FE', ink: '#1257B8' },
  done: { bg: '#E7F5EE', ink: '#0E6B49' },
  info: { bg: '#F2F4F7', ink: '#5B6577' },
};

const HAND: Record<FlowHand, { bg: string; ink: string; label: string }> = {
  치과: { bg: '#FFF6E5', ink: '#8A5A12', label: '치과가 할 일' },
  센터: { bg: '#FDECEA', ink: '#A32F2F', label: '센터가 할 일' },
  기계: { bg: '#F2F4F7', ink: '#5B6577', label: '스스로 다시 합니다' },
};

const CREDIT: Record<CreditsTone, { ink: string; note: string }> = {
  unknown: { ink: '#5B6577', note: '다음 내보내기 뒤에 숫자가 나옵니다' },
  ok: { ink: '#1A2130', note: `${CREDITS_LOW}건 이하가 되면 알림이 옵니다` },
  low: { ink: '#A32F2F', note: '곧 떨어집니다 — 요금제에서 채워 주세요' },
  empty: { ink: '#A32F2F', note: '다 떨어졌습니다 — 다음 주문부터 멈춥니다' },
};

const DOT: Record<DeviceState, string> = {
  offline: '#D64545',
  warn: '#E09A1B',
  ok: '#12855B',
  resting: '#B6BECC',
  legacy: '#B6BECC',
};

function clock(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function ago(iso: string | null, now: number): string {
  if (!iso) return '소식 없음';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

function Tile({ label, value, note, ink = '#1A2130' }: { label: string; value: string; note: string; ink?: string }) {
  return (
    <div className="rounded-xl border border-[#E8EBF0] bg-white px-4 py-3">
      <p className="text-[12px] font-semibold text-[#7C8595]">{label}</p>
      <p className="mt-1 text-[22px] font-bold tracking-[-0.03em] tabular-nums" style={{ color: ink }}>
        {value}
      </p>
      <p className="mt-0.5 break-keep text-[12px] leading-snug text-[#7C8595]">{note}</p>
    </div>
  );
}

function JobRow({ r, now }: { r: FlowView; now: number }) {
  const chip = CHIP[r.board.tone];
  const open = r.bucket === 'trouble' || r.bucket === 'running';
  const times: string[] = [];
  if (open) {
    times.push(`주문 뒤 ${minutesLabel(elapsedMinutes(r, now))}`);
  } else if (r.bucket === 'finished') {
    if (r.spans.total !== null) times.push(`주문부터 ${minutesLabel(r.spans.total)}`);
    if (r.spans.design !== null) times.push(`설계 ${minutesLabel(r.spans.design)}`);
    if (r.spans.wait !== null) times.push(`출력 대기 ${minutesLabel(r.spans.wait)}`);
    if (r.spans.print !== null) times.push(`출력 ${minutesLabel(r.spans.print)}`);
  }
  const marks: string[] = [];
  if (r.reprints > 0) marks.push(`다시 뽑기 ${r.reprints}번`);
  if (r.pauses > 0) marks.push(`출력 멈춤 ${r.pauses}번`);
  if (r.designTries > 0) marks.push(`설계 다시 걸기 ${r.designTries}번`);
  const closedWhy =
    r.bucket !== 'closed'
      ? null
      : r.orderStatus === 'cancelled'
        ? '주문 취소'
        : r.dismissedAt
          ? '치과가 그만둠'
          : '평소대로 진행';

  return (
    <li
      className="rounded-xl border bg-white px-4 py-3"
      style={{ borderColor: r.bucket === 'trouble' ? '#E9B4AE' : '#E8EBF0' }}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <b className="text-[14.5px] font-bold tracking-[-0.02em] text-[#1A2130]">{r.clinicName}</b>
        <Link
          href={`/design/orders/${r.orderId}`}
          className="text-[13px] font-semibold tabular-nums text-[#1279E8] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8]"
        >
          {r.orderNo}
        </Link>
        <span className="text-[13px] text-[#4A5567]">{r.patientLabel}</span>
        <span className="text-[13px] tabular-nums text-[#7C8595]">{r.teeth.length ? r.teeth.join(', ') : '치식 없음'}</span>
        <span className="ml-auto flex items-center gap-1.5">
          {r.hand ? (
            <span
              className="rounded-full px-2.5 py-0.5 text-[12px] font-bold"
              style={{ background: HAND[r.hand].bg, color: HAND[r.hand].ink }}
            >
              {HAND[r.hand].label}
            </span>
          ) : null}
          <span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={{ background: chip.bg, color: chip.ink }}>
            {closedWhy ?? r.board.status}
            {r.board.percent !== null && r.job.step === 'printing' ? ` ${r.board.percent}%` : ''}
          </span>
        </span>
      </div>

      {open ? <p className="mt-1.5 break-keep text-[13px] text-[#4A5567]">{r.board.detail}</p> : null}

      {/* 멈춘 건 — 일꾼이 남긴 원문을 센터에는 그대로 보여 줍니다 (치과에는 풀어 쓴 말이 갑니다) */}
      {r.bucket !== 'finished' && r.job.designNote ? (
        <p className="mt-1 break-keep text-[12.5px] text-[#7C8595]">일꾼의 말: {r.job.designNote}</p>
      ) : null}

      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-[#7C8595]">
        <span className="tabular-nums">{clock(r.createdAt)} 주문</span>
        {times.map((t) => (
          <span key={t} className="tabular-nums">
            {t}
          </span>
        ))}
        {marks.map((m) => (
          <span key={m} className="font-semibold text-[#8A5A12]">
            {m}
          </span>
        ))}
      </p>

      {/* ★ 카드에서도 바로 — 설계 파일은 있으면 늘, 지우기는 끝난 것·닫힌 것에만 (2026-12-02) */}
      {r.designFileId || canHideFlow(r) ? (
        <div className="mt-2 flex justify-end">
          <FlowRowActions orderId={r.orderId} orderNo={r.orderNo} designFileId={r.designFileId} canHide={canHideFlow(r)} />
        </div>
      ) : null}
    </li>
  );
}

function Section({ title, ink, rows, now }: { title: string; ink: string; rows: FlowView[]; now: number }) {
  if (rows.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-[12.5px] font-bold" style={{ color: ink }}>
        {title} {rows.length}
      </h2>
      <ul className="space-y-2">
        {rows.map((r) => (
          <JobRow key={r.orderId} r={r} now={now} />
        ))}
      </ul>
    </section>
  );
}

export default async function DesignFlowTempPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  const show = parseShow((await searchParams).show);
  const session = await requireManagerSector('design_center');
  const [board, devices] = await Promise.all([flowBoard(session.orgId as string), listDevices()]);

  if (!board.ok) {
    return (
      <div className="mx-auto max-w-[1120px] pb-10">
        <FlowTempTabs />
        <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#1A2130]">FlowTemp</h1>
        {/* ★ 못 읽은 것을 '도는 것이 없다' 로 보이게 하지 않습니다 */}
        <p role="alert" className="mt-4 rounded-xl border border-[#E9B4AE] bg-[#FDECEA] p-5 text-[13.5px] font-semibold text-[#A32F2F]">
          작업 줄을 읽지 못했습니다. 잠시 뒤 다시 열어 주세요. ({board.error})
        </p>
      </div>
    );
  }

  const now = board.now;
  const rows = sortFlow(board.jobs.map((j) => flowView(j, now)));
  const trouble = rows.filter((r) => r.bucket === 'trouble');
  const running = rows.filter((r) => r.bucket === 'running');
  const finished = rows.filter((r) => r.bucket === 'finished');

  const dayStart = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(now)) + 'T00:00:00+09:00').getTime();
  const finishedToday = finished.filter((r) => new Date(r.job.finishedAt ?? r.createdAt).getTime() >= dayStart);
  const list = flowList(rows, show);

  const withRole = devices.map((d) => {
    const role = deviceRole(d);
    return { ...d, role, state: deviceState({ ...d, role }, now) };
  });
  const server = withRole.find((d) => d.role === 'server') ?? null;
  // 프린터를 연결한 치과 PC 만 — FlowTemp 를 뽑는 자리 (시험용 가짜 프린터는 뺍니다)
  const clinicPcs = withRole.filter((d) => d.role === 'clinic' && d.status.printer?.kind && d.status.printer.kind !== 'mock');

  const credits = server?.status.credits;
  const tone = creditsTone(credits);
  const tally = clinicTally(rows);
  const tick = tickSeconds(rows);

  return (
    <div className="mx-auto max-w-[1120px] pb-10">
      {/* ★ key — 간격이 바뀌면 시계를 새로 겁니다 */}
      <TickRefresh key={tick} everySec={tick} />
      <FlowTempTabs />
      <div className="mb-5">
        <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#1A2130]">FlowTemp</h1>
        <p className="mt-1 text-[13px] text-[#7C8595]">
          {trouble.length === 0 ? '멈춘 건이 없습니다.' : `멈춘 건 ${trouble.length}건을 봐 주세요.`} 최근 {FLOW_BOARD_DAYS}일 ·
          {tick < 60 ? `${tick}초` : `${tick / 60}분`}마다 새로 읽습니다
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Tile
          label="남은 내보내기"
          value={typeof credits === 'number' ? `${credits}건` : '아직 모름'}
          note={CREDIT[tone].note}
          ink={CREDIT[tone].ink}
        />
        <Tile
          label="서버 PC"
          value={server ? server.status.doing ?? '대기' : '연결 안 됨'}
          note={
            server
              ? `설계 창 ${server.status.dentbird ?? '모름'} · ${ago(server.heartbeatAt ?? server.lastSeenAt, now)}`
              : '설계 PC 가 연결되어 있지 않습니다'
          }
          ink={server && server.state !== 'ok' ? '#A32F2F' : '#1A2130'}
        />
        <Tile
          label="지금"
          value={`도는 것 ${running.length} · 멈춘 것 ${trouble.length}`}
          note={`오늘 다 나온 것 ${finishedToday.length}건`}
          ink={trouble.length ? '#A32F2F' : '#1A2130'}
        />
      </div>

      <div className="mt-6 space-y-6">
        <Section title="멈춘 것" ink="#A32F2F" rows={trouble} now={now} />
        <Section title="도는 것" ink="#1257B8" rows={running} now={now} />

        {trouble.length === 0 && running.length === 0 ? (
          <p className="rounded-xl border border-[#E8EBF0] bg-white p-6 text-center text-[13.5px] text-[#98A2B3]">
            지금 도는 임시치아가 없습니다.
          </p>
        ) : null}

        {clinicPcs.length ? (
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-[12.5px] font-bold text-[#5B6577]">
              치과 PC 와 프린터 {clinicPcs.length}
              <Link
                href="/design/devices"
                className="font-semibold text-[#1279E8] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8]"
              >
                기기 탭에서 자세히
              </Link>
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {clinicPcs.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[#E8EBF0] bg-white px-4 py-2.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[d.state] }} aria-hidden="true" />
                  <b className="text-[13.5px] font-bold text-[#1A2130]">{d.orgName}</b>
                  <span className="text-[12.5px] text-[#7C8595]">
                    {stateLabel(d.state).split(' — ')[0]} · {ago(d.heartbeatAt ?? d.lastSeenAt, now)}
                  </span>
                  <span className="ml-auto text-[12.5px]" style={{ color: d.status.printer?.ok === false ? '#A32F2F' : '#7C8595' }}>
                    {d.status.printer?.ok === false ? '프린터 연결 안 됨' : '프린터 연결됨'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <Section title="오늘 다 나온 것" ink="#0E6B49" rows={finishedToday} now={now} />

        {tally.length ? (
          <section>
            <h2 className="mb-2 text-[12.5px] font-bold text-[#5B6577]">치과별 · 최근 {FLOW_BOARD_DAYS}일</h2>
            <div className="overflow-x-auto rounded-xl border border-[#E8EBF0] bg-white">
              <table className="w-full min-w-[420px] border-collapse text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-[#7C8595]">
                    <th className="px-4 py-2 font-semibold">치과</th>
                    <th className="px-3 py-2 text-right font-semibold">들어온 건</th>
                    <th className="px-3 py-2 text-right font-semibold">다 나옴</th>
                    <th className="px-3 py-2 text-right font-semibold">포기·취소</th>
                    <th className="px-4 py-2 text-right font-semibold">도는 중</th>
                  </tr>
                </thead>
                <tbody>
                  {tally.map((t) => (
                    <tr key={t.clinicName} className="border-t border-[#EEF1F5]">
                      <td className="px-4 py-2 font-semibold text-[#1A2130]">{t.clinicName}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#4A5567]">{t.total}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#0E6B49]">{t.done}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: t.closed ? '#8A5A12' : '#98A2B3' }}>
                        {t.closed}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-[#4A5567]">{t.open}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/*
          ★ 임시치아 목록 (사용자 요청 2026-12-02). 전에는 지난 건이 접힌 칸 둘에 나뉘어 있어
            "그동안 무엇이 들어왔나" 를 한 번에 볼 수 없었습니다. 표 하나로 펴고, 위에서 골라 봅니다.
          ★ 고른 것은 주소(?show=)에 남습니다 — 30초마다 새로 읽어도 고른 것이 풀리지 않습니다.
        */}
        <section id="list">
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-[12.5px] font-bold text-[#5B6577]">
              임시치아 목록 · 최근 {FLOW_BOARD_DAYS}일 {list.length}건
            </h2>
            <nav className="flex gap-1" aria-label="목록에서 고르기">
              {FLOW_SHOWS.map((f) => {
                const on = f.key === show;
                return (
                  <Link
                    key={f.key}
                    href={f.key === 'all' ? '/design/flowtemp#list' : `/design/flowtemp?show=${f.key}#list`}
                    scroll={false}
                    aria-current={on ? 'true' : undefined}
                    className={
                      'h-8 rounded-md px-3 text-[12.5px] font-semibold leading-8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8] ' +
                      (on ? 'bg-[#1A2130] text-white' : 'bg-[#F2F4F7] text-[#4A5567] hover:bg-[#E8EBF0]')
                    }
                  >
                    {f.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          {list.length === 0 ? (
            <p className="rounded-xl border border-[#E8EBF0] bg-white p-6 text-center text-[13.5px] text-[#98A2B3]">
              여기에 해당하는 임시치아가 없습니다.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E8EBF0] bg-white">
              <table className="w-full min-w-[860px] border-collapse text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-[#7C8595]">
                    <th className="px-4 py-2 font-semibold">주문한 때</th>
                    <th className="px-3 py-2 font-semibold">치과</th>
                    <th className="px-3 py-2 font-semibold">환자</th>
                    <th className="px-3 py-2 font-semibold">치식</th>
                    <th className="px-3 py-2 font-semibold">결과</th>
                    <th className="px-3 py-2 text-right font-semibold">걸린 시간</th>
                    <th className="px-3 py-2 font-semibold">주문번호</th>
                    {/*
                      ★ 단추 칸은 오른쪽에 붙여 둡니다 (2026-12-02 — "단추 어디 갔어").
                        표가 화면보다 넓으면 옆으로 밀려 마지막 칸이 안 보였습니다. 옆으로 밀어도 이 칸은 남습니다.
                    */}
                    <th className="sticky right-0 bg-white px-4 py-2 text-right font-semibold shadow-[-8px_0_8px_-8px_rgba(26,33,48,.12)]">
                      설계 파일 · 지우기
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const chip = CHIP[r.board.tone];
                    const took =
                      r.bucket === 'finished'
                        ? r.spans.total !== null
                          ? minutesLabel(r.spans.total)
                          : r.spans.print !== null
                            ? `출력 ${minutesLabel(r.spans.print)}`
                            : '—'
                        : r.bucket === 'closed'
                          ? '—'
                          : `${minutesLabel(elapsedMinutes(r, now))}째`;
                    const marks: string[] = [];
                    if (r.reprints > 0) marks.push(`다시 뽑기 ${r.reprints}`);
                    if (r.pauses > 0) marks.push(`멈춤 ${r.pauses}`);
                    return (
                      <tr key={r.orderId} className="border-t border-[#EEF1F5] align-top">
                        <td className="whitespace-nowrap px-4 py-2 tabular-nums text-[#4A5567]">{clock(r.createdAt)}</td>
                        <td className="px-3 py-2 font-semibold text-[#1A2130]">{r.clinicName}</td>
                        <td className="px-3 py-2 text-[#4A5567]">{r.patientLabel}</td>
                        <td className="px-3 py-2 tabular-nums text-[#4A5567]">{r.teeth.length ? r.teeth.join(', ') : '—'}</td>
                        <td className="px-3 py-2">
                          <span
                            className="inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold"
                            style={{ background: chip.bg, color: chip.ink }}
                          >
                            {flowResult(r)}
                          </span>
                          {marks.length ? (
                            <span className="ml-1.5 whitespace-nowrap text-[12px] font-semibold text-[#8A5A12]">{marks.join(' · ')}</span>
                          ) : null}
                          {/* 포기한 건은 왜 포기했는지 — 일꾼이 남긴 말 그대로 */}
                          {r.bucket === 'closed' && r.job.designNote ? (
                            <span className="mt-0.5 block break-keep text-[12px] text-[#7C8595]">{r.job.designNote}</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-[#4A5567]">{took}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <Link
                            href={`/design/orders/${r.orderId}`}
                            className="font-semibold tabular-nums text-[#1279E8] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1279E8]"
                          >
                            {r.orderNo}
                          </Link>
                        </td>
                        <td className="sticky right-0 bg-white px-4 py-1.5 shadow-[-8px_0_8px_-8px_rgba(26,33,48,.12)]">
                          <FlowRowActions
                            orderId={r.orderId}
                            orderNo={r.orderNo}
                            designFileId={r.designFileId}
                            canHide={canHideFlow(r)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
