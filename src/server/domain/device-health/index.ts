// =========================================================
// 놓을 위치: src/server/domain/device-health/index.ts
//
// 기기 상태판 — 치과 PC·설계 PC 가 잘 도는지 (사용자 요청 2026-10-16).
//
// ★ 꺼진 것을 **모르는 것**이 가장 위험합니다. 2026-10-16 설계 PC 프로그램이
//   한꺼번에 꺼졌는데 아무도 몰랐고, 메이트 exocad 요청을 아무도 안 가져갔습니다.
// ★ 새 에이전트는 1분마다 상태를 보냅니다(heartbeatAt). 옛 에이전트는 안 보내서
//   '옛 판' 으로 따로 둡니다 — 꺼졌다고 단정하지 않습니다.
// ★ 상태에 환자 정보를 싣지 않습니다. 받는 쪽(sanitizeStatus)에서도 정한 칸만 받습니다.
// ★ Next.js 도 Supabase 도 모르는 순수 계산입니다.
// =========================================================

import { olderThan } from '@/server/domain/agent';

/** 기기가 상태를 보내는 간격 — tools/exocad-launcher/heartbeat.py INTERVAL_SECONDS 와 같아야 합니다 */
export const HEARTBEAT_INTERVAL_SECONDS = 300;
/**
 * 상태 보고가 이만큼 없으면 꺼진 것으로 봅니다 — 두 번 놓치고 1분 여유.
 *
 * ★★ 2026-11-06 사용자 "명령도 안 내렸는데 뻘거냐": 10/27 Vercel 호출을 줄이며 보내는 간격을 1분 → 5분으로
 *   늘렸는데 이 값은 180초(1분 간격 기준) 그대로였습니다. 켜져 있는 기기가 보낸 지 3분만 지나면 '꺼짐' 으로
 *   빨갛게 떴습니다. 간격을 바꾸면 이 값도 같이 바꿉니다(시험이 둘의 관계를 봅니다).
 */
export const HEARTBEAT_OFFLINE_SECONDS = HEARTBEAT_INTERVAL_SECONDS * 2 + 60;
/** 오류가 이만큼 안에 있었으면 '확인 필요' 로 둡니다 */
export const RECENT_ERROR_MINUTES = 60;

/**
 * 기기 하나의 상태.
 *   ok       정상
 *   warn     켜져 있지만 최근 오류가 있음
 *   offline  상태 보고가 끊김 — **봐야 하는** 꺼짐
 *   resting  치과 PC 가 꺼져 있지만 걸린 일이 없고 오늘 이미 켜졌던 것 — 퇴근 (2026-11-16)
 *   legacy   옛 판 — 상태를 안 보냄. 마지막 소식만 압니다
 */
export type DeviceState = 'ok' | 'warn' | 'offline' | 'resting' | 'legacy';

/** 치과 PC 가 이 시각(한국)까지 한 번도 안 켜졌으면 그날은 '안 켜진 날' 로 봅니다 */
export const NO_SHOW_HOUR_KST = 13;

const KST_MS = 9 * 3_600_000;

/**
 * 치과 PC 가 **오늘 안 나타났는가** — 한국 시각 오후 1시가 넘었는데 오늘 소식이 한 번도 없을 때.
 *
 * ★ 진료 시간은 치과마다 달라서 "몇 시부터 몇 시" 를 정하지 않습니다 (사용자 2026-11-16).
 *   대신 **하루에 한 번이라도 켜졌는가**만 봅니다. 늦게 여는 치과도 오후 1시면 켜져 있습니다.
 * ★ 일요일은 보지 않습니다.
 */
export function noShowToday(heartbeatAt: string | null, now: number): boolean {
  const kst = new Date(now + KST_MS);
  if (kst.getUTCDay() === 0) return false;
  if (kst.getUTCHours() < NO_SHOW_HOUR_KST) return false;
  if (!heartbeatAt) return true;
  const midnight = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - KST_MS;
  return new Date(heartbeatAt).getTime() < midnight;
}

export interface DeviceHealthInput {
  heartbeatAt: string | null;
  lastSeenAt: string | null;
  lastErrorAt: string | null;
  /** 마지막 오류 글 — 순간 끊김인지 가리는 데 씁니다. 모르면 비워 둡니다 */
  lastError?: string | null;
  /** 설계 PC 가 스스로 본 '빠진 것' — 하나라도 있으면 확인 필요 */
  status?: { missing?: string[]; dentbird?: string };
  /** 어느 PC 인가 — 안 주면 꺼짐을 늘 '봐야 하는 꺼짐' 으로 봅니다 */
  role?: DeviceRole;
  /** 그 치과에 **아직 안 끝난 출력 일감** 수 */
  openJobs?: number;
}

export function deviceState(d: DeviceHealthInput, now: number): DeviceState {
  if (!d.heartbeatAt) return 'legacy';
  if (now - new Date(d.heartbeatAt).getTime() > HEARTBEAT_OFFLINE_SECONDS * 1000) {
    /*
      ★★ 치과가 퇴근하며 PC 를 끄는 것은 고장이 아닙니다 (사용자 2026-11-16 "이게 무슨 소리야").
        전에는 꺼지면 무조건 빨간 '꺼짐' 이었습니다. 이제 치과 PC 는
          - 걸린 출력 일감이 있거나
          - 오늘 오후 1시까지 한 번도 안 켜졌을 때
        만 빨갛게 봅니다. 그 밖에는 '꺼져 있음' — 정상 묶음에 조용히 둡니다.
      ★ 서버 PC·디자인 PC 는 늘 켜져 있어야 하므로 전과 같습니다.
    */
    if (d.role === 'clinic' && !(d.openJobs && d.openJobs > 0) && !noShowToday(d.heartbeatAt, now)) return 'resting';
    return 'offline';
  }
  // ★ 2026-10-16 빠진 설정 하나가 아무 말 없이 일을 멈췄습니다. 빠지면 바로 노랗게
  if (d.status?.missing?.length) return 'warn';
  // ★ 2026-11-11 크롬에 못 붙는 동안은 계속 '확인 필요' — 한 시간 지났다고 정상으로 돌아가면 안 됩니다
  if (dentbirdBlocked(d.status)) return 'warn';
  // ★ 순간 끊김(인터넷이 잠깐 끊겼다 바로 붙은 것)은 '확인 필요' 로 두지 않습니다 (사용자 2026-12-07 —
  //   "바로 회복된 건 표시 안 하게"). 그 오류는 다시 붙은 뒤에야 보고되므로, 보고가 왔다는 것이 곧 회복입니다.
  //   계속 끊겨 있으면 위의 '꺼짐' 판정이 잡습니다. 지난 기록에는 그대로 남습니다.
  if (d.lastErrorAt && now - new Date(d.lastErrorAt).getTime() < RECENT_ERROR_MINUTES * 60_000 && !isNetworkBlip(d.lastError)) {
    return 'warn';
  }
  return 'ok';
}

/**
 * 기기가 서버에 잠깐 못 닿았다는 오류인가 — 치과 인터넷·공유기가 순간 끊길 때 나옵니다.
 * ★ 에이전트·일꾼이 그 경우 '서버에 닿지 못했습니다' 로 시작하는 말을 남깁니다(tools/exocad-launcher).
 */
export function isNetworkBlip(message: string | null | undefined): boolean {
  const m = message ?? '';
  return /서버에 닿지 못했습니다/.test(m) || /getaddrinfo failed|WinError 100(53|54|60|61)|timed out/i.test(m);
}

const LABEL: Record<DeviceState, string> = {
  ok: '정상',
  warn: '확인 필요',
  offline: '꺼짐',
  resting: '꺼져 있음',
  legacy: '옛 판 — 상태를 안 보냄',
};

export function stateLabel(s: DeviceState): string {
  return LABEL[s];
}

/** 판이 뒤처졌나 — 옛 판이면 상태판에 표시 */
export function versionBehind(version: string | null | undefined, latest: string): boolean {
  return !!version && olderThan(version, latest);
}

// ---------- 받은 상태를 거르기 ----------
//
// ★ 기기가 보낸 것을 그대로 표에 넣지 않습니다. **정한 칸만**, 정한 길이로.
//   기기 열쇠가 새어도 표에 아무거나 쌓이지 않고, 환자 정보가 섞여 들어오지 않습니다.

export interface DeviceStatus {
  kind?: 'clinic' | 'design';
  host?: string;
  /** 치과 PC — 스캔 감시 폴더가 있는가 */
  folderOk?: boolean;
  /** 치과 PC — 지켜보는 중인가. 옛 판(1.3.24 까지)은 안 보냅니다 — 없으면 모르는 것 */
  watching?: boolean;
  /** 치과 PC — 프린터 */
  printer?: { kind?: string; ip?: string; ok?: boolean };
  /** 설계 PC — 덴트버드 창 상태(문구) */
  dentbird?: string;
  /** 설계 PC — 지켜보기들이 마지막으로 소식을 남긴 지 몇 초 */
  watchers?: Record<string, number>;
  /** 설계 PC — 일하는 데 꼭 필요한데 **빠진 것** (설계 열쇠·런처 설정·시작프로그램 등) */
  missing?: string[];
  /** 지금 하는 일 — '대기' · '디자인 중' 등 (주문 번호까지만, 환자 이름 없음) */
  doing?: string;
  /** 설계 PC — 설계 서비스의 남은 내보내기 횟수. 마지막 내보내기 때 읽은 값 (없으면 모르는 것) */
  credits?: number;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

export function sanitizeStatus(raw: unknown): DeviceStatus {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: DeviceStatus = {};
  if (r.kind === 'clinic' || r.kind === 'design') out.kind = r.kind;
  const host = str(r.host, 60);
  if (host) out.host = host;
  if (typeof r.folderOk === 'boolean') out.folderOk = r.folderOk;
  if (typeof r.watching === 'boolean') out.watching = r.watching;
  if (r.printer && typeof r.printer === 'object') {
    const p = r.printer as Record<string, unknown>;
    out.printer = {
      kind: str(p.kind, 20),
      ip: str(p.ip, 40),
      ok: typeof p.ok === 'boolean' ? p.ok : undefined,
    };
  }
  const dentbird = str(r.dentbird, 120);
  if (dentbird) out.dentbird = dentbird;
  if (r.watchers && typeof r.watchers === 'object') {
    const w: Record<string, number> = {};
    for (const [k, v] of Object.entries(r.watchers as Record<string, unknown>).slice(0, 8)) {
      if (/^[a-z_]{1,30}$/.test(k) && typeof v === 'number' && Number.isFinite(v)) w[k] = Math.max(0, Math.round(v));
    }
    out.watchers = w;
  }
  if (Array.isArray(r.missing)) {
    out.missing = r.missing
      .slice(0, 10)
      .map((m) => str(m, 120))
      .filter((m): m is string => !!m);
  }
  const doing = str(r.doing, 80);
  if (doing) out.doing = doing;
  if (typeof r.credits === 'number' && Number.isFinite(r.credits) && r.credits >= 0 && r.credits < 100000) {
    out.credits = Math.round(r.credits);
  }
  return out;
}

/**
 * 남은 내보내기 횟수가 이 아래면 센터에 알립니다 (2026-12-02).
 * ★ 0 이 되면 일꾼이 내보내기를 누르지 않고 멈춥니다 — 잘못된 물건은 안 나가지만 그 순간부터
 *   **모든 치과의 FlowTemp 가 섭니다.** 미리 아는 장치가 없었습니다.
 */
export const CREDITS_LOW = 5;

export function creditsLow(status: DeviceStatus | null | undefined): boolean {
  return typeof status?.credits === 'number' && status.credits <= CREDITS_LOW;
}

/**
 * 이번 보고에서 **처음** 모자라졌는가 — 1분마다 같은 알림이 쌓이지 않게.
 * ★ 앞 보고에 횟수가 없었으면(옛 일꾼·처음 보고) 모자란 것으로 보지 않았던 것 — 한 번 알립니다.
 */
export function justCreditsLow(prev: DeviceStatus | null | undefined, next: DeviceStatus | null | undefined): boolean {
  return creditsLow(next) && !creditsLow(prev);
}

/**
 * 설계 PC 가 '덴트버드 로그인 풀림' 을 알렸는가 (2026-10-23).
 * ★ 설계 일꾼이 상태 문구를 '로그인 풀림' 으로 **시작**합니다(_health).
 */
export function dentbirdLoggedOut(status: DeviceStatus | null | undefined): boolean {
  return !!status?.dentbird?.startsWith('로그인 풀림');
}

/**
 * 서버 PC 일꾼이 '크롬에 못 붙는다' 고 알렸는가 (2026-11-11).
 *
 * ★ 치과 시연에서 주문이 '차례를 기다립니다' 로 멈췄습니다. 윈도우가 일꾼의 보조 프로그램을 막았는데
 *   상태판은 '켜짐 · 대기' 였습니다. 일꾼이 쉬는 동안 스스로 확인하고, 막히면 상태 문구를
 *   '못 붙음' 으로 **시작**합니다(design_worker._health).
 * ★ **디자인센터에만** 알립니다 (사용자 — "치과엔 혼란만 줄 것 같다"). 치과 화면은 그대로입니다.
 */
export function dentbirdBlocked(status: { dentbird?: string } | null | undefined): boolean {
  return !!status?.dentbird?.startsWith('못 붙음');
}

/** 이번 보고에서 **처음** 막혔는가 */
export function justBlocked(
  prev: { dentbird?: string } | null | undefined,
  next: { dentbird?: string } | null | undefined,
): boolean {
  return dentbirdBlocked(next) && !dentbirdBlocked(prev);
}

/**
 * 서버 PC 의 덴트버드 전용 창이 **꺼진 채로 있는가** (2026-11-26).
 *
 * ★ 창이 꺼져도 다음 주문에 일꾼이 다시 띄웁니다. 그런데 그 주문은 그만큼 늦고, 새 창이
 *   로그인을 다시 물으면 거기서 섭니다. 전에는 꺼져 있어도 아무 알림이 없어 기기 화면을
 *   열어 봐야만 알았습니다.
 * ★ 일꾼이 3분 넘게 꺼져 있을 때만 상태 문구를 '창 꺼짐' 으로 **시작**합니다(_health).
 *   재부팅 직후 창이 뜨기 전의 잠깐('꺼짐')에는 안 울립니다.
 */
export function dentbirdClosed(status: { dentbird?: string } | null | undefined): boolean {
  return !!status?.dentbird?.startsWith('창 꺼짐');
}

/** 이번 보고에서 **처음** 꺼진 것으로 굳었는가 */
export function justClosed(
  prev: { dentbird?: string } | null | undefined,
  next: { dentbird?: string } | null | undefined,
): boolean {
  return dentbirdClosed(next) && !dentbirdClosed(prev);
}

/** 이번 보고에서 **처음** 풀렸는가 — 1분마다 같은 알림이 쌓이지 않게 */
export function justLoggedOut(prev: DeviceStatus | null | undefined, next: DeviceStatus | null | undefined): boolean {
  return dentbirdLoggedOut(next) && !dentbirdLoggedOut(prev);
}

export interface DeviceEventInput {
  level: 'error' | 'warn' | 'info';
  message: string;
}

/** 기기가 올린 오류들 — 한 번에 20개, 한 줄 300자까지 */
export function sanitizeEvents(raw: unknown): DeviceEventInput[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 20)
    .map((e) => {
      const r = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      const level = r.level === 'warn' || r.level === 'info' ? r.level : 'error';
      const message = str(r.message, 300);
      return message ? { level, message } : null;
    })
    .filter((e): e is DeviceEventInput => e !== null);
}

/** 지켜보기가 죽었다고 볼 시간 (watch_common.STALE_SECONDS 와 같게) */
export const WATCHER_STALE_SECONDS = 180;

/** 설계 PC — 소식이 끊긴 지켜보기 이름들 */
export function staleWatchers(w: Record<string, number> | undefined): string[] {
  return Object.entries(w ?? {})
    .filter(([, age]) => age > WATCHER_STALE_SECONDS)
    .map(([name]) => name);
}

// ---------- 역할과 보여 줄 것 (사용자 2026-10-21 "어지럽구나 · 서버 PC / 디자인 PC 나눠줘") ----------

export type DeviceRole = 'server' | 'design' | 'clinic';

/**
 * 어느 PC 인가.
 * ★ 설계 기기는 둘로 갈립니다 — exocad 지켜보기를 맡은 쪽이 **디자인 PC**, 설계 일꾼·임시치아를
 *   맡은 쪽이 **서버 PC** (2026-10-21 이관). 기기가 보낸 상태(watchers·doing)로 가립니다.
 */
export function deviceRole(input: { orgType?: string | null; status?: DeviceStatus | null }): DeviceRole {
  const st = input.status ?? {};
  const isDesign = input.orgType === 'design_center' || st.kind === 'design';
  if (!isDesign) return 'clinic';
  if (st.watchers && 'exocad_watch' in st.watchers) return 'design';
  if ((st.doing ?? '').startsWith('exocad')) return 'design';
  return 'server';
}

export const ROLE_LABEL: Record<DeviceRole, string> = { server: '서버 PC', design: '디자인 PC', clinic: '치과 PC' };

export interface DeviceEvent {
  at: string;
  level: string;
  message: string;
}

/**
 * 카드에 바로 보일 기록과 접어 둘 기록.
 *
 * ★ 지난 일까지 다 펼쳐 놓으니 지금 어떤지가 안 보였습니다. **정상인 기기는 최근 한 시간 안의
 *   것 하나만**, 문제가 있는 기기는 제일 최근 것 하나만 바로 보이고, 나머지는 접습니다.
 */
export function splitEvents(
  events: DeviceEvent[],
  state: DeviceState,
  now: number,
  /** 마지막 소식 — 꺼진 기기에서 '꺼지기 직전의 오류' 를 가리는 데 씁니다 */
  lastSeenAt?: string | null,
): { shown: DeviceEvent[]; folded: DeviceEvent[] } {
  const sorted = [...events].sort((a, b) => b.at.localeCompare(a.at));
  if (sorted.length === 0) return { shown: [], folded: [] };
  const head = sorted[0];
  const window = RECENT_ERROR_MINUTES * 60_000;
  const fresh = now - new Date(head.at).getTime() < window;
  /*
    ★★ **지난 오류를 지금 일처럼 보이지 않습니다** (사용자 2026-11-16).
      전에는 문제 기기면 제일 최근 오류를 나이와 상관없이 맨 앞에 보였습니다. 저녁에 꺼진
      치과 PC 카드에 아침 10시의 오류가 빨갛게 떠서, 그것 때문에 꺼진 것처럼 읽혔습니다.
      - 켜져 있는 기기: 최근 한 시간 안의 것만
      - 꺼진 기기: **꺼지기 직전 한 시간** 안의 것만 (그 오류가 꺼짐의 단서일 수 있습니다)
      - 퇴근한 기기: 보이지 않습니다
  */
  let show = fresh;
  if (state === 'offline') {
    const last = lastSeenAt ? new Date(lastSeenAt).getTime() : NaN;
    show = Number.isFinite(last) ? last - new Date(head.at).getTime() < window : fresh;
  }
  if (state === 'resting') show = false;
  return show ? { shown: [head], folded: sorted.slice(1) } : { shown: [], folded: sorted };
}

/** 카드를 묶는 칸 — 문제 / 정상 / 옛 판 */
export type DeviceGroup = 'trouble' | 'fine' | 'legacy';

export function deviceGroup(state: DeviceState): DeviceGroup {
  if (state === 'offline' || state === 'warn') return 'trouble';
  if (state === 'legacy') return 'legacy';
  // 'resting'(퇴근한 치과 PC)은 정상 묶음입니다 — 봐 달라고 하지 않습니다
  return 'fine';
}
