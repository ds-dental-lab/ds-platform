// =========================================================
// 놓을 위치: src/components/layout/UnreadPing.tsx
//
// 안 읽은 알림을 **탭 제목**과 **소리**로 알립니다.
// (사용자 결정 2026-08-13 — 카톡 대신 먼저 해 보는 가장 싼 방법)
//
// ★ 왜 이것부터인가.
//   센터는 이 앱을 하루 종일 켜 둡니다. 그렇다면 창을 다른 탭으로
//   넘겨 놨을 때 **탭 제목이 (1) 로 바뀌고 소리가 한 번 나는 것**만으로
//   "지금 봐주세요" 의 대부분이 전달됩니다. 서비스워커도 도메인도
//   권한 팝업도 필요 없습니다.
//
// ★ 소리 파일을 안 씁니다.
//   짧은 두 음을 그 자리에서 만듭니다(WebAudio). 파일을 받아 넣으면
//   저작권을 확인해야 하고, 용량도 늡니다. 알림음은 그럴 값어치가
//   없습니다.
//
// ★ 소리는 끌 수 있어야 합니다.
//   못 끄는 소리는 결국 스피커를 끄게 만들고, 그러면 정작 필요한 때
//   못 듣습니다. 종 안에 스위치를 뒀고 여기서는 그 값을 읽습니다.
// =========================================================

'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { titleWithUnread, shouldPing } from '@/server/domain/ping';

/*
  소리를 낼지 말지. 브라우저에 남습니다 — 계정이 아니라 **그 자리**의
  설정입니다. 같은 사람이 사무실 PC 에서는 켜 두고 집에서는 꺼 둘 수
  있어야 합니다.

  ★ 서버에는 localStorage 가 없습니다.
    첫 그림은 '켬' 으로 그리고, 화면에 붙은 뒤 실제 값으로 맞춥니다.
    useSyncExternalStore 가 그 두 값을 갈라 받습니다 — 직접 맞추려고
    하면 서버와 첫 그림이 어긋나 경고가 납니다.
*/
const PING_SOUND_KEY = 'ds-flow-ping-sound';

const listeners = new Set<() => void>();

export function isPingSoundOn(): boolean {
  return window.localStorage.getItem(PING_SOUND_KEY) !== 'off';
}

/** 서버에서 그릴 때의 값 */
export function pingSoundDefault(): boolean {
  return true;
}

export function setPingSound(on: boolean): void {
  window.localStorage.setItem(PING_SOUND_KEY, on ? 'on' : 'off');
  for (const listener of listeners) listener();
}

export function subscribePingSound(onChange: () => void): () => void {
  listeners.add(onChange);
  // 다른 탭에서 끄면 이 탭도 따라갑니다
  window.addEventListener('storage', onChange);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

export interface UnreadPingProps {
  unreadCount: number;
}

export default function UnreadPing({ unreadCount }: UnreadPingProps) {
  const pathname = usePathname();
  const router = useRouter();
  const before = useRef<number | null>(null);
  // 숨어 있는 동안 숫자가 바뀌었나 — 돌아오면 종 안의 목록을 다시 받습니다
  const stale = useRef(false);

  /*
    ★ 화면을 옮기면 Next 가 제목을 다시 씁니다.
      그래서 pathname 도 의존성에 넣어, 옮긴 뒤에 한 번 더 붙입니다.
      안 그러면 다른 메뉴로 가는 순간 (2) 가 사라집니다.
  */
  useEffect(() => {
    document.title = titleWithUnread(document.title, unreadCount);
  }, [unreadCount, pathname]);

  useEffect(() => {
    if (shouldPing(before.current, unreadCount) && isPingSoundOn()) {
      void beep();
    }
    before.current = unreadCount;
  }, [unreadCount]);

  /*
    ★★ **안 보고 있어도 울립니다** (사용자 2026-12-10 — "실시간으로 울리는 게 아니라 화면을 누르고
      있어야 하네").
      전에는 종의 숫자가 화면 새로 고침(AutoRefresh)에만 얹혀 왔습니다. 그것은 ① 보고 있는
      탭에서만 돌고 ② HOME·주문 화면에만 있습니다. 그래서 exocad 를 쓰느라 탭을 내려 두면
      돌아와 눌러 보기 전까지 소리가 안 났습니다 — 종은 바로 그때 울려야 하는 것입니다.
    ★ 숫자 하나만 **DB 에 직접** 묻습니다. 화면을 다시 그리는 것이 아니라서 숨은 탭에서 돌려도
      가볍고, 버셀을 거치지 않습니다. 무엇이 보이는지는 RLS 가 정합니다(종과 같은 조회).
    ★ 숨은 탭의 타이머는 브라우저가 늦춥니다(오래 숨으면 1분에 한 번). 그래서 "바로" 는 아니고
      **길어야 1분쯤**입니다. 화면을 다시 그리는 일은 돌아왔을 때 한 번만 합니다.
    ★ 소리는 여전히 "늘어났을 때만". 위의 길과 같은 before 를 써서 두 번 울리지 않습니다.
  */
  useEffect(() => {
    const supabase = createClient();
    let alive = true;
    let busy = false;

    async function ask() {
      if (busy) return;
      busy = true;
      try {
        const { count, error } = await supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .is('read_at', null);
        if (!alive || error || count === null) return;
        if (count === before.current) return;

        if (shouldPing(before.current, count) && isPingSoundOn()) void beep();
        before.current = count;
        document.title = titleWithUnread(document.title, count);

        if (document.visibilityState === 'visible') router.refresh();
        else stale.current = true;
      } catch {
        /* 다음 차례에 다시 묻습니다 */
      } finally {
        busy = false;
      }
    }

    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      if (stale.current) {
        stale.current = false;
        router.refresh();
      }
      void ask();
    }

    const timer = window.setInterval(() => void ask(), WATCH_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);

  return null;
}

/**
 * 알림 종소리 — 「딩동」 을 두 번.
 *
 * ★★ **크고 길게 바꿨습니다** (사용자 요청 2026-12-09 — "내가 알아차릴 수 있게 잘 들리는 걸로").
 *   전에는 0.2초짜리 작은 두 음이었습니다. 사무실에서 튀지 않게 만든 것인데, 그래서
 *   기계 소리에 묻혀 못 들었습니다. 수거 요청처럼 **바로 손을 써야 하는 신호**가 생겼으니
 *   놓치지 않는 쪽이 맞습니다.
 *     길이  0.2초 → 약 3초 (딩동 · 딩동)
 *     크기  0.18 → 0.5, 배음을 얹어 작은 스피커에서도 들리게
 * ★ 끄는 스위치는 그대로입니다 (종 안의 「소리」). 그 옆 「들어보기」 로 크기를 미리 듣습니다.
 *
 * ★ 실패해도 조용히 넘어갑니다.
 *   브라우저는 사람이 한 번도 안 누른 페이지에서 소리를 막습니다.
 *   막혔다고 화면에 무언가 띄우면, 소리가 필요 없는 사람에게
 *   쓸데없는 말을 거는 셈입니다. 제목은 어차피 바뀝니다.
 */
/** 안 읽은 수를 몇 초마다 물을까 */
const WATCH_EVERY_MS = 20_000;

export async function beep(): Promise<void> {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return;

    const ctx = new Ctor();
    if (ctx.state === 'suspended') await ctx.resume();

    // ★ 음이 겹치는 순간에도 찢어지지 않게 한 번 눌러 줍니다
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);

    const now = ctx.currentTime + 0.02;

    for (const [hz, at] of CHIME) bell(ctx, out, hz, now + at);

    // 다 울리면 정리합니다 — 안 닫으면 탭마다 오디오가 쌓입니다
    window.setTimeout(() => void ctx.close(), (CHIME_END + 0.3) * 1000);
  } catch {
    /* 소리는 덤입니다 */
  }
}

/**
 * [주파수, 시작(초)] — 도 → 솔 (딩동), 1.1초 뒤 한 번 더.
 *
 * ★ **한 옥타브 넘게 낮췄습니다** (사용자 2026-12-09 — "잘 들려, 근데 좀 더 묵직한 소리로").
 *   처음 것은 높은 미·도(1318·1046Hz)라 또렷하지만 가볍게 들렸습니다. 지금은 523·392Hz 이고
 *   울림을 0.9초 → 1.4초로 늘렸습니다.
 * ★ 더 낮추지는 않습니다. 노트북·모니터 스피커는 300Hz 아래를 거의 못 냅니다 —
 *   묵직하게 만들려다 안 들리게 됩니다. 대신 배음(2·3배)이 작은 스피커에서도 음을 실어 줍니다.
 */
const CHIME: readonly (readonly [number, number])[] = [
  [523.25, 0],
  [392.0, 0.35],
  [523.25, 1.1],
  [392.0, 1.45],
];
const BELL_LENGTH = 1.4;
const CHIME_END = 1.45 + BELL_LENGTH;
// 낮은 음은 같은 크기여도 작게 들립니다 — 조금 올립니다
const BELL_PEAK = 0.5;

/** 종 한 번 — 기본음에 배음 둘을 얹고 길게 사그라지게 */
function bell(ctx: AudioContext, out: AudioNode, hz: number, at: number): void {
  // 기본음 · 배음 둘 · 한 옥타브 아래(몸통 — 큰 스피커에서 묵직함을 더합니다)
  const partials: readonly (readonly [number, number])[] = [
    [1, 1],
    [2, 0.4],
    [3, 0.18],
    [0.5, 0.3],
  ];

  for (const [multiple, share] of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.value = hz * multiple;

    // 뚝 끊으면 '틱' 하는 잡음이 납니다. 빠르게 올리고 서서히 줄입니다
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(BELL_PEAK * share, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + BELL_LENGTH);

    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + BELL_LENGTH + 0.05);
  }
}
