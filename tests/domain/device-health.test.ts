// 기기 상태판 판정 (2026-10-16)
import { describe, it, expect } from 'vitest';
import {
  isNetworkBlip,
  deviceState,
  noShowToday,
  HEARTBEAT_INTERVAL_SECONDS,
  HEARTBEAT_OFFLINE_SECONDS,
  sanitizeEvents,
  sanitizeStatus,
  staleWatchers,
  versionBehind,
  deviceRole,
  splitEvents,
  deviceGroup,
  dentbirdLoggedOut,
  justLoggedOut,
  dentbirdBlocked,
  justBlocked,
  dentbirdClosed,
  justClosed,
} from '@/server/domain/device-health';

const now = Date.parse('2026-10-16T05:00:00Z');

describe('기기 상태', () => {
  it('상태를 안 보낸 옛 판은 꺼졌다고 단정하지 않는다', () => {
    expect(deviceState({ heartbeatAt: null, lastSeenAt: '2026-10-13T00:00:00Z', lastErrorAt: null }, now)).toBe('legacy');
  });
  it('11분 넘게 소식이 없으면 꺼짐 — 5분 간격이라 4분은 켜짐 (2026-11-06)', () => {
    expect(deviceState({ heartbeatAt: '2026-10-16T04:56:00Z', lastSeenAt: null, lastErrorAt: null }, now)).toBe('ok');
    expect(deviceState({ heartbeatAt: '2026-10-16T04:48:00Z', lastSeenAt: null, lastErrorAt: null }, now)).toBe('offline');
    expect(HEARTBEAT_OFFLINE_SECONDS).toBeGreaterThan(HEARTBEAT_INTERVAL_SECONDS * 2);
  });
  it('켜져 있고 한 시간 안에 오류가 있으면 확인 필요', () => {
    expect(deviceState({ heartbeatAt: '2026-10-16T04:59:30Z', lastSeenAt: null, lastErrorAt: '2026-10-16T04:30:00Z' }, now)).toBe('warn');
    expect(deviceState({ heartbeatAt: '2026-10-16T04:59:30Z', lastSeenAt: null, lastErrorAt: '2026-10-16T03:00:00Z' }, now)).toBe('ok');
  });
  it('★ 빠진 것이 있으면 오류가 없어도 확인 필요 (2026-10-16 런처 설정이 조용히 빠짐)', () => {
    const on = { heartbeatAt: '2026-10-16T04:59:30Z', lastSeenAt: null, lastErrorAt: null };
    expect(deviceState({ ...on, status: { missing: ['런처 설정(config.json)'] } }, now)).toBe('warn');
    expect(deviceState({ ...on, status: { missing: [] } }, now)).toBe('ok');
    // 꺼진 것이 먼저입니다
    expect(deviceState({ ...on, heartbeatAt: '2026-10-16T04:48:00Z', status: { missing: ['x'] } }, now)).toBe('offline');
  });
  it('판이 뒤처졌는지', () => {
    expect(versionBehind('1.3.1', '1.3.2')).toBe(true);
    expect(versionBehind('1.3.2', '1.3.2')).toBe(false);
    expect(versionBehind(null, '1.3.2')).toBe(false);
  });
});

describe('기기가 보낸 것을 거른다', () => {
  it('정한 칸만 받고 길이를 자른다', () => {
    const s = sanitizeStatus({ kind: 'clinic', host: 'PC', folderOk: true, patientName: '홍길동', printer: { kind: 'bambu', ok: false, secret: 'x' } });
    expect(s).toEqual({ kind: 'clinic', host: 'PC', folderOk: true, printer: { kind: 'bambu', ip: undefined, ok: false } });
    expect(JSON.stringify(s)).not.toContain('홍길동');
  });
  it('지켜보기 이름은 정한 꼴만', () => {
    expect(sanitizeStatus({ watchers: { temp_watch: 12.4, 'bad name!': 3 } }).watchers).toEqual({ temp_watch: 12 });
  });
  it('오류는 20개·300자까지, 빈 것은 버린다', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ message: `오류 ${i}` }));
    expect(sanitizeEvents(many)).toHaveLength(20);
    expect(sanitizeEvents([{ message: 'x'.repeat(500) }])[0].message).toHaveLength(300);
    expect(sanitizeEvents([{ message: '  ' }, null, 'str'])).toEqual([]);
  });
  it('빠진 것 목록은 10개·120자까지, 글자만', () => {
    const s = sanitizeStatus({ missing: ['설계 열쇠', 3, '', 'y'.repeat(200), ...Array(20).fill('z')] });
    expect(s.missing).toHaveLength(8); // 앞 10개 중 숫자·빈칸 둘 빼고
    expect(s.missing![1]).toHaveLength(120);
    expect(sanitizeStatus({ missing: 'x' }).missing).toBeUndefined();
  });
  it('멈춘 지켜보기', () => {
    expect(staleWatchers({ temp_watch: 20, exocad_watch: 400 })).toEqual(['exocad_watch']);
  });
});

describe('서버 PC / 디자인 PC / 치과 PC (사용자 2026-10-21)', () => {
  it('exocad 지켜보기를 맡은 설계 기기가 디자인 PC, 나머지 설계 기기는 서버 PC', () => {
    expect(deviceRole({ orgType: 'design_center', status: { kind: 'design', watchers: { exocad_watch: 3 }, doing: 'exocad 대기' } })).toBe('design');
    expect(deviceRole({ orgType: 'design_center', status: { kind: 'design', watchers: { temp_watch: 2 }, doing: '대기' } })).toBe('server');
    expect(deviceRole({ orgType: 'clinic', status: { kind: 'clinic' } })).toBe('clinic');
  });

  it('정상 기기는 한 시간 안의 기록 하나만, 문제 기기는 제일 최근 것 하나만 보이고 나머지는 접힘', () => {
    const now = Date.parse('2026-10-21T03:30:00Z');
    const ev = (min: number) => ({ at: new Date(now - min * 60_000).toISOString(), level: 'error' as const, message: 'x' });
    const old = [ev(120), ev(200)];
    expect(splitEvents(old, 'ok', now)).toEqual({ shown: [], folded: old });
    const mixed = [ev(200), ev(10)];
    const r = splitEvents(mixed, 'ok', now);
    expect(r.shown.map((e) => e.at)).toEqual([ev(10).at]);
    expect(r.folded).toHaveLength(1);
    // ★ 지난 오류는 문제 기기에서도 앞에 내놓지 않습니다 (2026-11-16)
    expect(splitEvents(old, 'warn', now).shown).toHaveLength(0);
    expect(splitEvents(mixed, 'warn', now).shown).toHaveLength(1);
    expect(splitEvents([], 'offline', now)).toEqual({ shown: [], folded: [] });
  });

  it('묶음 — 꺼짐·확인 필요는 문제, 정상은 정상, 옛 판은 따로', () => {
    expect(deviceGroup('offline')).toBe('trouble');
    expect(deviceGroup('warn')).toBe('trouble');
    expect(deviceGroup('ok')).toBe('fine');
    expect(deviceGroup('legacy')).toBe('legacy');
  });
});

describe('덴트버드 로그인 풀림 알림 (2026-10-23)', () => {
  it('상태 문구가 로그인 풀림으로 시작하면 풀린 것', () => {
    expect(dentbirdLoggedOut({ dentbird: '로그인 풀림 — 다른 곳에서 같은 계정으로 로그인해 이 창이 끊겼습니다' })).toBe(true);
    expect(dentbirdLoggedOut({ dentbird: '로그인 풀림' })).toBe(true);
    expect(dentbirdLoggedOut({ dentbird: '켜짐' })).toBe(false);
    expect(dentbirdLoggedOut({})).toBe(false);
    expect(dentbirdLoggedOut(null)).toBe(false);
  });

  it('처음 풀린 보고에만 알립니다 — 1분마다 쌓이지 않게', () => {
    expect(justLoggedOut({ dentbird: '켜짐' }, { dentbird: '로그인 풀림 — x' })).toBe(true);
    expect(justLoggedOut(null, { dentbird: '로그인 풀림' })).toBe(true);
    expect(justLoggedOut({ dentbird: '로그인 풀림 — x' }, { dentbird: '로그인 풀림 — x · 못 쓰는 상태(쉬는 중)' })).toBe(false);
    expect(justLoggedOut({ dentbird: '로그인 풀림' }, { dentbird: '켜짐' })).toBe(false);
  });

  it('긴 까닭이 붙어도 거르기에서 살아남습니다 (120자)', () => {
    const s = sanitizeStatus({ dentbird: '로그인 풀림 — ' + '가'.repeat(200) });
    expect(dentbirdLoggedOut(s)).toBe(true);
  });
});

describe('크롬에 못 붙음 (2026-11-11 치과 시연이 차례 기다리기에서 멈춤)', () => {
  const at = '2026-10-16T04:59:30Z';

  it("상태 문구가 '못 붙음' 으로 시작하면 막힌 것", () => {
    expect(dentbirdBlocked({ dentbird: '못 붙음 — 윈도우 보안이 막았습니다' })).toBe(true);
    expect(dentbirdBlocked({ dentbird: '켜짐' })).toBe(false);
    expect(dentbirdBlocked({ dentbird: '로그인 풀림 — x' })).toBe(false);
    expect(dentbirdBlocked(null)).toBe(false);
  });

  it('처음 막힌 보고에만 알립니다', () => {
    expect(justBlocked({ dentbird: '켜짐' }, { dentbird: '못 붙음 — x' })).toBe(true);
    expect(justBlocked({ dentbird: '못 붙음 — x' }, { dentbird: '못 붙음 — x · 못 쓰는 상태(쉬는 중)' })).toBe(false);
    expect(justBlocked({ dentbird: '못 붙음 — x' }, { dentbird: '켜짐' })).toBe(false);
  });

  it('막혀 있는 동안은 오류가 오래됐어도 계속 확인 필요', () => {
    const base = { heartbeatAt: at, lastSeenAt: at, lastErrorAt: '2026-10-15T00:00:00Z' };
    expect(deviceState({ ...base, status: { dentbird: '못 붙음 — x' } }, now)).toBe('warn');
    expect(deviceState({ ...base, status: { dentbird: '켜짐' } }, now)).toBe('ok');
  });
});

describe('퇴근한 치과 PC 는 고장이 아닙니다 (2026-11-16)', () => {
  // 2026-11-16 은 월요일. 18:26 KST = 09:26Z
  const evening = Date.parse('2026-11-16T09:26:00Z');
  const offAt = '2026-11-16T08:50:50Z'; // 17:50 KST 에 꺼짐
  const base = { heartbeatAt: offAt, lastSeenAt: offAt, lastErrorAt: null };

  it('걸린 일이 없고 오늘 켜졌던 치과 PC 는 꺼져 있음 — 정상 묶음', () => {
    expect(deviceState({ ...base, role: 'clinic', openJobs: 0 }, evening)).toBe('resting');
    expect(deviceGroup('resting')).toBe('fine');
  });

  it('걸린 출력 일감이 있으면 빨간 꺼짐', () => {
    expect(deviceState({ ...base, role: 'clinic', openJobs: 1 }, evening)).toBe('offline');
  });

  it('서버 PC · 디자인 PC 는 전과 같이 꺼짐', () => {
    expect(deviceState({ ...base, role: 'server', openJobs: 0 }, evening)).toBe('offline');
    expect(deviceState({ ...base, role: 'design', openJobs: 0 }, evening)).toBe('offline');
    // 역할을 안 주면 조심스러운 쪽 — 꺼짐
    expect(deviceState(base, evening)).toBe('offline');
  });

  it('다음 날 오후 1시까지 안 켜지면 꺼짐, 그 전에는 꺼져 있음', () => {
    const nextMorning = Date.parse('2026-11-17T01:00:00Z'); // 화 10:00 KST
    const nextNoon = Date.parse('2026-11-17T04:05:00Z'); // 화 13:05 KST
    expect(deviceState({ ...base, role: 'clinic', openJobs: 0 }, nextMorning)).toBe('resting');
    expect(deviceState({ ...base, role: 'clinic', openJobs: 0 }, nextNoon)).toBe('offline');
  });

  it('일요일에는 안 켜져도 꺼져 있음', () => {
    const sat = '2026-11-21T04:00:00Z'; // 토 13:00 KST 에 꺼짐
    const sunday = Date.parse('2026-11-22T06:00:00Z'); // 일 15:00 KST
    expect(noShowToday(sat, sunday)).toBe(false);
    expect(deviceState({ heartbeatAt: sat, lastSeenAt: sat, lastErrorAt: null, role: 'clinic', openJobs: 0 }, sunday)).toBe('resting');
  });

  it('오늘 새벽 0시 직후에 켜졌어도 오늘 켜진 것', () => {
    const noon = Date.parse('2026-11-17T04:05:00Z');
    expect(noShowToday('2026-11-16T15:00:30Z', noon)).toBe(false); // 화 00:00:30 KST
    expect(noShowToday('2026-11-16T14:59:30Z', noon)).toBe(true); // 월 23:59:30 KST
  });

  it('아침의 오류를 저녁에 꺼진 카드 앞에 내놓지 않습니다', () => {
    const morning = [{ at: '2026-11-16T01:10:30Z', level: 'error', message: '물어보기 실패' }]; // 10:10 KST
    expect(splitEvents(morning, 'resting', evening, offAt).shown).toHaveLength(0);
    expect(splitEvents(morning, 'offline', evening, offAt).shown).toHaveLength(0);
    // 꺼지기 20분 전의 오류는 단서라 보입니다
    const justBefore = [{ at: '2026-11-16T08:30:00Z', level: 'error', message: '프린터 연결 끊김' }];
    expect(splitEvents(justBefore, 'offline', evening, offAt).shown).toHaveLength(1);
  });
});

describe('덴트버드 창 꺼짐 알림 (2026-11-26)', () => {
  it("'창 꺼짐' 으로 시작할 때만 — 잠깐의 '꺼짐' 은 아니다", () => {
    expect(dentbirdClosed({ dentbird: '창 꺼짐 — 전용 창이 없습니다' })).toBe(true);
    expect(dentbirdClosed({ dentbird: '꺼짐' })).toBe(false);
    expect(dentbirdClosed({ dentbird: '켜짐' })).toBe(false);
    expect(dentbirdClosed(null)).toBe(false);
  });

  it('처음 굳은 보고에만 알린다', () => {
    expect(justClosed({ dentbird: '꺼짐' }, { dentbird: '창 꺼짐 — x' })).toBe(true);
    expect(justClosed({ dentbird: '창 꺼짐 — x' }, { dentbird: '창 꺼짐 — x' })).toBe(false);
    expect(justClosed({ dentbird: '창 꺼짐 — x' }, { dentbird: '켜짐' })).toBe(false);
  });
});

describe('순간 끊김은 확인 필요로 두지 않습니다 (사용자 2026-12-07)', () => {
  const now = new Date('2026-12-07T04:10:00Z').getTime();
  const on = { heartbeatAt: '2026-12-07T04:09:00Z', lastSeenAt: '2026-12-07T04:09:30Z', lastErrorAt: '2026-12-07T04:07:47Z' };

  it('★ 서버에 잠깐 못 닿았다가 다시 붙었으면 정상', () => {
    const lastError = '물어보기 실패: 서버에 닿지 못했습니다 — <urlopen error [Errno 11001] getaddrinfo failed>';
    expect(deviceState({ ...on, lastError }, now)).toBe('ok');
  });

  it('다른 오류는 전처럼 한 시간 동안 확인 필요', () => {
    expect(deviceState({ ...on, lastError: '프린터 — 아무 프린터도 못 찾았습니다' }, now)).toBe('warn');
    expect(deviceState({ ...on, lastError: null }, now)).toBe('warn');
  });

  it('끊긴 채 신호가 없으면 순간 끊김이어도 꺼짐으로 봅니다', () => {
    const off = { heartbeatAt: '2026-12-07T03:40:00Z', lastSeenAt: null, lastErrorAt: '2026-12-07T03:40:00Z' };
    expect(deviceState({ ...off, lastError: '서버에 닿지 못했습니다' }, now)).toBe('offline');
  });

  it('순간 끊김의 말들', () => {
    expect(isNetworkBlip('물어보기 실패: 서버에 닿지 못했습니다 — <urlopen error [WinError 10053] …>')).toBe(true);
    expect(isNetworkBlip('<urlopen error [WinError 10060] …>')).toBe(true);
    expect(isNetworkBlip('일시 정지 — 필라멘트가 끊겼거나 떨어졌을 수 있습니다')).toBe(false);
    expect(isNetworkBlip(null)).toBe(false);
  });
});
