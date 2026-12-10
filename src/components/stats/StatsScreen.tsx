// =========================================================
// 놓을 위치: src/components/stats/StatsScreen.tsx
//
// 관리 통계 (초안). 디자인센터만 봅니다.
//
// ★ 이 화면은 **어디를 들여다볼지 고르는 자리**입니다.
//   평가표가 아닙니다. 리메이크가 곧 디자인 잘못은 아닙니다 —
//   쉐이드가 안 맞았을 수도, 치과에서 다시 뜬 것일 수도 있습니다.
//   화면에 그렇게 적어 둡니다. 안 적으면 숫자가 혼자 걸어다닙니다.
//
// ★ 비율 옆에 늘 건수를 붙입니다.
//   '33.3%' 만 있으면 세 건 중 한 건인지 서른 건 중 열 건인지 모릅니다.
//   모수가 적으면 표를 답니다.
//
// ★ 차례는 일한 양으로 잡습니다 (domain/stats).
//   리메이크율로 줄 세우면 화면을 열자마자 사람이 맨 위에 섭니다.
// =========================================================

import Link from 'next/link';
import { formatPercent, isSmallSample } from '@/server/domain/stats';
import type { DesignStats } from '@/server/repositories/stats';
import type { ReasonTally } from '@/server/domain/remake-reason';

export interface StatsScreenProps {
  stats: DesignStats;
  /** 리메이크 사유 집계 (사용자 요청 2026-08-14) */
  reasons: ReasonTally;
  /** 기간 고르개가 쓰는 값들 */
  months: { value: string; label: string }[];
  month: string;
  /** 매출 통계 — 머리 바로 아래에 놓입니다 (2026-12-10) */
  revenue?: React.ReactNode;
}

export default function StatsScreen({ stats, reasons, months, month, revenue }: StatsScreenProps) {
  return (
    <div className="space-y-3.5">
      {/* ---------- 머리 ---------- */}
      {/*
        ★ 머리를 다시 짰습니다 (사용자 2026-12-10 — "이건 좀 세련되게").
          전에는 숫자 다섯을 테두리 상자 다섯에 넣어 넷 + 하나로 줄이 꺾였습니다.
          이제 상자 없이 **한 줄**에 세우고 가는 세로선으로만 나눕니다. 숫자는 키우고,
          달 고르개는 한 덩어리로 붙였습니다. '초안' 딱지는 뗐습니다.
      */}
      <section className="rounded-lg border border-[#E8EBF0] bg-white">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-6 pt-5">
          <h1 className="text-[19px] font-bold tracking-tight text-[#1A2130]">관리 통계</h1>
          <p className="text-[13px] text-[#98A2B3]">
            {stats.from.replaceAll('-', '.')} – {stats.to.slice(5).replace('-', '.')} · 접수일 기준
          </p>

          <div className="ml-auto flex overflow-hidden rounded-md border border-[#DDE2EA]">
            {months.map((m) => (
              <Link
                key={m.value}
                href={`/design/stats?month=${m.value}`}
                className={
                  'h-9 border-l border-[#DDE2EA] px-4 text-[13.5px] font-semibold leading-9 first:border-l-0 ' +
                  (m.value === month
                    ? 'bg-[#1A2130] text-white'
                    : 'bg-white text-[#4A5567] hover:bg-[#F4F6F9]')
                }
              >
                {m.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 border-t border-[#EEF1F5] sm:grid-cols-5">
          <Stat label="접수" value={`${stats.orders}건`} />
          {/* ★ 건수 옆에 개수를 붙입니다 (사용자 요청 2026-10-12).
              한 건이 치아 하나일 때도 스물셋일 때도 있어, 건수만으로는
              일량이 안 보입니다 */}
          <Stat label="치아" value={`${stats.teeth}개`} />
          <Stat label="리메이크" value={`${stats.remakes}건`} />
          <Stat label="리페어" value={`${stats.repairs}건`} />
          <Stat
            label="리메이크율"
            value={formatPercent(stats.remakeRate)}
            warn={isSmallSample(stats.orders)}
          />
        </div>
      </section>

      {revenue}

      {/* ---------- 리메이크 사유 ---------- */}
      <ReasonSection reasons={reasons} remakes={stats.remakes} />

      {/* ---------- 디자이너별 ---------- */}
      <section className="rounded-lg border border-[#E8EBF0] bg-white">
        <header className="flex items-baseline gap-2 border-b border-[#E8EBF0] px-5 py-3.5">
          <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">디자이너별 일량</h2>
          <span className="text-[13px] text-[#98A2B3]">{stats.designers.length}명</span>
        </header>

        <p className="border-b border-[#E8EBF0] bg-[#FBFCFD] px-5 py-2.5 text-[13px] leading-relaxed text-[#98A2B3]">
          <b className="font-semibold text-[#4A5567]">배정된 담당 디자이너</b>를 기준으로 셉니다.
          리메이크는 <b className="font-semibold text-[#4A5567]">원주문을 디자인한 사람</b>에게
          답니다 — 다만 리메이크 사유가 디자인 탓이 아닌 경우가 많습니다.{' '}
          <b className="font-semibold text-[#4A5567]">삭제된 주문</b>은 잡음·넘김·치아에 넣지 않고
          삭제 칸에 따로 적습니다.
          <br />
          <b className="font-semibold text-[#4A5567]">완성 금액</b>은 그 기간에{' '}
          <b className="font-semibold text-[#4A5567]">배송된</b> 건의 치과 판매가입니다. 깎아 준
          조정은 빼지 않고, 리메이크·리페어는 0원입니다. 사람을 세우는 숫자가 아니라 어디를
          들여다볼지 고르는 숫자로 봐 주세요.
        </p>

        {stats.designers.length === 0 ? (
          <Empty>이 기간에 디자인을 잡은 기록이 없습니다.</Empty>
        ) : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E8EBF0] text-left text-[13px] text-[#98A2B3]">
                <Th className="pl-5">디자이너</Th>
                <Th right>잡음</Th>
                <Th right>넘김</Th>
                <Th right>치아</Th>
                <Th right>삭제</Th>
                <Th right>완성 금액</Th>
                <Th right>평균 소요</Th>
                <Th right>리메이크</Th>
                <Th right className="pr-5">
                  리메이크율
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F2F5]">
              {stats.designers.map((row) => (
                <tr key={row.userId} className="hover:bg-[#F8F9FB]">
                  <Td className="pl-5 font-semibold text-[#1A2130]">{row.name}</Td>
                  <Td right>{row.picked}</Td>
                  <Td right>{row.handed}</Td>
                  {/* ★ 넘긴 건의 치아 개수. 큰 건을 맡은 사람이 여기서 드러납니다 */}
                  <Td right>{row.handedTeeth}</Td>
                  {/*
                    ★ 디자인을 잡은 뒤 삭제된 주문 — 잡음·넘김·치아에는 **안 들어갑니다**
                      (사용자 결정 2026-11-15). 손이 간 일이라 여기 따로 적습니다.
                  */}
                  <Td right>
                    {row.deleted === 0 ? (
                      <span className="text-[#C4CBD6]">—</span>
                    ) : (
                      <span
                        title="디자인을 잡은 뒤 삭제된 주문입니다. 잡음·넘김·치아에는 들어가지 않습니다"
                        className="text-[#98A2B3]"
                      >
                        {row.deleted}건 · {row.deletedTeeth}개
                      </span>
                    )}
                  </Td>
                  {/*
                    ★ 단가 미정이 섞이면 그 사실을 답니다 (2026-08-13).
                      0원으로 조용히 세면 그 사람 능률이 낮아 보입니다.
                  */}
                  <Td right>
                    <span className="font-semibold tabular-nums text-[#1A2130]">
                      {row.amount.toLocaleString('ko-KR')}
                    </span>
                    {row.amountUnpriced && (
                      <span
                        title="단가를 안 정한 제품이 섞여 있어 실제보다 적습니다"
                        className="ml-1 font-bold text-[#B3312C]"
                      >
                        *
                      </span>
                    )}
                  </Td>
                  <Td right>{row.avgDays === null ? '—' : `${row.avgDays}일`}</Td>
                  <Td right>{row.remade}</Td>
                  <Td right className="pr-5">
                    <RateCell part={row.remade} whole={row.handed} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ---------- 치과별 ---------- */}
      <section className="rounded-lg border border-[#E8EBF0] bg-white">
        <header className="flex items-baseline gap-2 border-b border-[#E8EBF0] px-5 py-3.5">
          <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">치과별 주문</h2>
          <span className="text-[13px] text-[#98A2B3]">{stats.clinics.length}곳</span>
        </header>

        {stats.clinics.length === 0 ? (
          <Empty>이 기간에 들어온 주문이 없습니다.</Empty>
        ) : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E8EBF0] text-left text-[13px] text-[#98A2B3]">
                <Th className="pl-5">치과</Th>
                <Th right>주문</Th>
                <Th right>치아</Th>
                <Th right>리메이크</Th>
                <Th right>리페어</Th>
                <Th right className="pr-5">
                  리메이크율
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F2F5]">
              {stats.clinics.map((row) => (
                <tr key={row.orgId} className="hover:bg-[#F8F9FB]">
                  <Td className="pl-5 font-semibold text-[#1A2130]">{row.name}</Td>
                  <Td right>{row.orders}</Td>
                  <Td right>{row.teeth}</Td>
                  <Td right>{row.remakes}</Td>
                  <Td right>{row.repairs}</Td>
                  <Td right className="pr-5">
                    <RateCell part={row.remakes} whole={row.orders} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ---------- 아직 못 넣은 것 ---------- */}
      <section className="rounded-lg border border-dashed border-[#DDE2EA] bg-[#FBFCFD] px-5 py-4">
        <h2 className="text-[14px] font-bold tracking-tight text-[#4A5567]">
          아직 못 넣은 것
        </h2>
        <ul className="mt-2 space-y-1 text-[13px] leading-relaxed text-[#98A2B3]">
          <li>· 제품별·재료별 물량, 기공소별 납기 지킴률</li>
          <li>· 달끼리 견주기 (지난달 대비 ↑↓)</li>
          <li>· 내려받기 (엑셀)</li>
        </ul>
      </section>
    </div>
  );
}

// ---------- 조각들 ----------

function RateCell({ part, whole }: { part: number; whole: number }) {
  const value = whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

  return (
    <span className={value !== null && value >= 10 ? 'font-bold text-[#C77700]' : ''}>
      {formatPercent(value)}
      {/* ★ 모수가 적으면 비율을 믿을 수 없습니다 — 세 건 중 하나가 33.3% 입니다 */}
      {isSmallSample(whole) && (
        <span className="ml-1 text-[11px] font-normal text-[#C4CBD6]" title="건수가 적어 비율을 믿기 어렵습니다">
          ({whole}건)
        </span>
      )}
    </span>
  );
}

/** 숫자 하나 — 상자 없이, 숫자는 크게 단위는 작게 */
function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  const found = /^([\d.,]+)(.*)$/.exec(value);
  const figure = found ? found[1] : value;
  const unit = found ? found[2] : '';

  return (
    <div className="border-l border-[#EEF1F5] px-6 py-4 first:border-l-0">
      <p className="text-[13px] text-[#7A8597]">{label}</p>
      <p className="mt-1 whitespace-nowrap text-[26px] font-bold leading-tight tracking-[-0.03em] tabular-nums text-[#1A2130]">
        {figure}
        <span className="ml-0.5 text-[14px] font-semibold tracking-normal text-[#7A8597]">{unit}</span>
        {warn && <span className="ml-2 text-[12px] font-normal tracking-normal text-[#B5761B]">건수 적음</span>}
      </p>
    </div>
  );
}

function Th({
  children,
  right,
  className = '',
}: {
  children: React.ReactNode;
  right?: boolean;
  className?: string;
}) {
  return (
    <th className={`px-2 py-2 font-medium ${right ? 'text-right' : ''} ${className}`}>{children}</th>
  );
}

function Td({
  children,
  right,
  className = '',
}: {
  children: React.ReactNode;
  right?: boolean;
  className?: string;
}) {
  return (
    <td className={`px-2 py-2.5 tabular-nums ${right ? 'text-right' : ''} ${className}`}>
      {children}
    </td>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-16 text-center text-[14px] text-[#98A2B3]">{children}</p>;
}

/**
 * 리메이크 사유. (사용자 요청 2026-08-14 — "재발방지하고 싶거든")
 *
 * ★ **적힌 것만 셉니다.** 사유 입력은 선택 사항이라, 리메이크 건수와
 *   사유가 적힌 건수는 다릅니다. 그 차이를 화면에 적어 둡니다 —
 *   안 적으면 '리메이크 12건인데 사유는 5건' 을 보고 표가 틀린 줄 압니다.
 *
 * ★ **주문 수와 사유 수도 다릅니다.** 중복으로 고를 수 있어서
 *   합계가 주문 수보다 큽니다. 둘을 나란히 둡니다.
 *
 * ★ 여기도 평가표가 아닙니다. 갈래에 '기공소' 와 '디자인' 이 같이
 *   있는 것은 탓하려는 것이 아니라, 어디를 손봐야 덜 생기는지
 *   고르려는 것입니다.
 */
function ReasonSection({ reasons, remakes }: { reasons: ReasonTally; remakes: number }) {
  const covered = remakes > 0 ? Math.round((reasons.orders / remakes) * 100) : null;

  return (
    <section className="rounded-lg border border-[#E8EBF0] bg-white">
      <header className="flex flex-wrap items-baseline gap-2 border-b border-[#E8EBF0] px-5 py-3.5">
        <h2 className="text-[14px] font-bold tracking-tight text-[#1A2130]">리메이크 사유</h2>
        <span className="text-[13px] text-[#98A2B3]">
          {reasons.orders}건에 사유 {reasons.picks}개
        </span>

        {covered !== null && (
          <span className="ml-auto text-[13px] text-[#98A2B3]">
            리메이크 {remakes}건 중 <b className="font-semibold text-[#4A5567]">{covered}%</b> 가
            적혀 있습니다
          </span>
        )}
      </header>

      <p className="border-b border-[#E8EBF0] bg-[#FBFCFD] px-5 py-2.5 text-[13px] leading-relaxed text-[#98A2B3]">
        사유 입력은 <b className="font-semibold text-[#4A5567]">선택</b>이라, 적힌 것만 셉니다.
        한 건에 사유를 <b className="font-semibold text-[#4A5567]">여러 개</b> 고를 수 있어 사유
        수가 건수보다 많습니다. 어디를 손봐야 덜 생기는지 고르는 숫자입니다.
      </p>

      {reasons.picks === 0 ? (
        <Empty>이 기간에 적힌 리메이크 사유가 없습니다.</Empty>
      ) : (
        <>
          {/* 갈래별 — 어느 쪽이 큰지 한눈에 */}
          <div className="grid gap-2.5 border-b border-[#E8EBF0] px-5 py-4 sm:grid-cols-2 lg:grid-cols-3">
            {reasons.groups.map((g) => (
              <div key={g.key} className="rounded-md border border-[#E8EBF0] px-3 py-2.5">
                <div className="flex items-baseline gap-2">
                  <b className="text-[13.5px] font-bold text-[#1A2130]">{g.name}</b>
                  <span className="ml-auto text-[13.5px] font-extrabold tabular-nums text-[#1279E8]">
                    {g.count}
                  </span>
                  <span className="text-[12.5px] tabular-nums text-[#98A2B3]">
                    {formatPercent(g.share)}
                  </span>
                </div>

                {/* 막대는 눈으로 견주라고 답니다. 숫자는 위에 이미 있습니다 */}
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#F0F2F5]">
                  <div
                    className="h-full rounded-full bg-[#1279E8]"
                    style={{ width: `${g.share ?? 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E8EBF0] text-left text-[13px] text-[#98A2B3]">
                <Th className="pl-5">코드</Th>
                <Th>갈래</Th>
                <Th>사유</Th>
                <Th right className="pr-5">
                  건수
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F2F5]">
              {reasons.reasons.map((r) => (
                <tr key={r.code} className="hover:bg-[#F8F9FB]">
                  <Td className="pl-5 font-bold text-[#1279E8]">{r.code}</Td>
                  <Td className="text-[#98A2B3]">{r.groupName}</Td>
                  <Td className="text-[#1A2130]">
                    <span className="mr-2 rounded bg-[#F0F2F5] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#4A5567]">
                      {r.tag}
                    </span>
                    {r.label}
                  </Td>
                  <Td right className="pr-5 font-bold">
                    {r.count}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
