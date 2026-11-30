# -*- coding: utf-8 -*-
r"""자동 임시치아 — **폴더에 떨어지면 알아서 보냅니다** (2026-10-14).

    pythonw temp_watch.py

★★ **왜 — 여기가 마지막 사람 손이었습니다.** 덴트버드에서 받은 STL 을
  창에서 **골라** 줘야 했습니다. 다른 자리는 다 자동인데 그 한 번 때문에
  사람이 PC 앞을 못 떠납니다.

  스캔 올리기 — 자동 · 주문 등록 — 사람(의도라 그대로) ·
  덴트버드 설계 — 사람 · **STL 고르기 — 사람 ← 여기** ·
  자르기·보내기 — 자동 · 「비웠습니다」 — 사람(프린터가 신호를 안 줌) ·
  출력 — 자동

★ 고르는 재료는 **치식**입니다. 덴트버드가 `.constructionInfo` 에 적어
  주고(dentbird_case), 서버가 이미 그 값으로 주문서와 대조합니다. 같은
  재료를 막는 데 말고 **찾는 데**도 씁니다.

★★ **애매하면 안 보냅니다.** 같은 치식으로 기다리는 주문이 둘이면 멈추고
  적어 둡니다 — 반쯤 맞는 것으로 고르면 **엉뚱한 이의 크라운이 치과에서
  그대로 출력됩니다.** 그때는 사람이 창에서 고르면 됩니다(그 길은 그대로
  남아 있습니다).

★ 지켜보는 폴더는 설정에서 바꿉니다 (design_agent.json 의 `watch`).
  기본은 내려받기 폴더입니다.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

STATE = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow"
DESIGN_SETTINGS = STATE / "design_agent.json"
LOG = STATE / "launcher" / "임시치아-지켜보기.txt"
WORK = STATE / "임시치아"

#: 몇 초마다 폴더를 보나
POLL_SECONDS = 5
#: 파일이 **다 쓰였는지** 보는 법 — 크기가 이만큼 그대로면 다 온 것입니다.
#:   ★ 안 기다리면 내려받다 만 STL 을 자릅니다. 조용히 깨진 물건이 나옵니다.
SETTLE_SECONDS = 6
#: 뜨기 전에 있던 파일은 건드리지 않습니다 (지난 것을 지금 보내면 안 됩니다)
#:   — 뜬 뒤에 **새로 생긴 것**만 봅니다.
BACKOFF_SECONDS = 60

#: ★★★ **크라운인 것만 집습니다.** 덴트버드는 한 벌을 통째로 내놓습니다 —
#:   크라운 옆에 **상악·하악 스캔**이 같이 나옵니다:
#:
#:       2026-08-21_차정순-upperjaw.stl              ← 통짜 상악 스캔
#:       2026-08-21_차정순-upperjaw_27-27-crown.stl  ← 크라운
#:       2026-08-21_차정순-upperjaw_27.constructionInfo
#:
#:   그런데 `dentbird_case.beside()` 는 같은 폴더에서 **머리글자가 겹치는**
#:   정보 파일을 고릅니다. 그래서 통짜 상악 스캔한테도 치식 27 이 붙습니다.
#:   그대로 두면 **악궁 전체를 잘라 치과에서 출력합니다.**
#: ★ 그래서 이름에 이 낱말이 있는 것만 봅니다. 모르는 이름이면 **안 집고
#:   적어 둡니다** — 덴트버드가 이름을 바꾸면 아무 일도 안 일어나는 쪽이
#:   악궁을 뽑는 쪽보다 낫습니다. 적어 둔 것을 보고 낱말을 늘리면 됩니다.
#: ★ 브릿지는 `…_26-27-26-27-bridge.stl` 로 옵니다 (2026-10-30 치ㅣ ORD-261030-011 실측) —
#:   'crown' 이 없어 "크라운 이름이 아닙니다" 로 건너뛰었고 설계 일꾼이 10분을 헛기다렸습니다.
DESIGN_WORDS = ("crown", "bridge")
#: 이 낱말이 있으면 스캔입니다 — 낱말이 겹쳐도 이쪽이 이깁니다
SCAN_WORDS = ("upperjaw", "lowerjaw", "antagonist", "preparation", "scan", "margin")


def is_design(stl: Path, words: tuple[str, ...]) -> bool:
    low = stl.stem.lower()
    if not any(w in low for w in words):
        return False
    # ★ `…-upperjaw_27-27-crown.stl` 처럼 둘 다 든 이름이 있습니다.
    #   **크라운 낱말이 뒤에** 오면 크라운입니다.
    last_design = max(low.rfind(w) for w in words if w in low)
    last_scan = max((low.rfind(w) for w in SCAN_WORDS if w in low), default=-1)
    return last_design > last_scan

seen: set[str] = set()


def say(line: str) -> None:
    text = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {line}"
    try:
        print(text, flush=True)
    except Exception:  # noqa: BLE001
        pass
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(text + "\n")
    except OSError:
        pass


def post(url: str, body: dict, token: str) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode("utf-8", "replace")
        try:
            return json.loads(text)
        except ValueError:
            return {"ok": False, "error": f"답이 JSON 이 아닙니다 ({text[:60]!r})"}
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "replace"))
        except (ValueError, OSError):
            return {"ok": False, "error": f"서버가 {e.code} 로 답했습니다"}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return {"ok": False, "error": f"서버에 닿지 못했습니다 — {e}"}


def settled(path: Path) -> bool:
    """다 쓰였나 — 크기가 멈췄는지 봅니다"""
    try:
        first = path.stat().st_size
    except OSError:
        return False
    time.sleep(SETTLE_SECONDS)
    try:
        return path.stat().st_size == first and first > 0
    except OSError:
        return False


def key_of(p: Path) -> str:
    """본 파일의 표 — 이름만이 아니라 **수정 시각·크기까지** (2026-10-16 점검)

    ★★ 덴트버드는 같은 스캔이면 같은 이름으로 내보냅니다(Maxilla_Base_17-17-crown.stl).
      이름만 기억하면 폴더를 비운 뒤 같은 이름으로 온 새 크라운을 '본 것' 으로
      건너뛰었습니다.
    """
    try:
        st = p.stat()
        return f"{p.name}|{st.st_mtime_ns}|{st.st_size}"
    except OSError:
        return p.name


#: 올리기를 몇 번 해 볼까 — 잠깐의 끊김은 다시 하면 됩니다
DELIVER_TRIES = 3
DELIVER_RETRY_SECONDS = 20


def handle(stl: Path, base: str, token: str) -> None:
    from dentbird_case import check as check_case  # noqa: PLC0415
    from deliver import deliver  # noqa: PLC0415
    from orient import DEFAULT_RX, DEFAULT_RY  # noqa: PLC0415

    looked = check_case(stl)
    if not looked.ok:
        say(f"{stl.name} — 멈춤: {looked.message}")
        # ★ 설계 일꾼이 10분을 헛기다리지 않게 까닭을 남깁니다 — 일꾼이 읽고 바로 멈춥니다 (2026-11-11)
        import export_tag as _tag  # noqa: PLC0415
        _tag.refuse(looked.message, stl.name)
        return
    if not looked.teeth:
        say(f"{stl.name} — 치식을 못 읽어 넘어갑니다 ({looked.message})")
        return

    say(f"{stl.name} — 치식 {'·'.join(str(t) for t in looked.teeth)}")

    # ★ 설계 일꾼의 이름표가 맞으면 그 주문으로 (2026-10-16 점검)
    import export_tag  # noqa: PLC0415
    tag = export_tag.read()
    # ★ 파일 이름의 주문번호와 이름표를 함께 봅니다 (2026-11-30) — 늦은 파일이 다른 주문으로 가지 않게
    how, body = export_tag.route(stl.name, tag, looked.teeth)
    if how == "skip":
        say(f"  안 올립니다 — {body['why']}")
        return
    if tag and tag.get("orderNo") and not export_tag.order_no_in(stl.name):
        say("  이름에 주문번호가 없습니다 — 이름표·치식으로 찾습니다")
    expected = body.get("orderId")

    last = ""
    for attempt in range(1, DELIVER_TRIES + 1):
        # ★ 매번 다시 짝을 찾습니다 — 올리기 열쇠(token)가 10분짜리라 새로 받습니다
        got = post(f"{base}/api/device/auto-print/match", body, token)
        if not got.get("ok"):
            last = f"주문을 못 찾았습니다: {got.get('error')}"
            say(f"  {last}")
            # ★ 서버에 못 닿은 것이면 다시, 짝이 없다는 답이면 그만
            if "닿지 못했습니다" not in str(got.get("error")):
                break
        else:
            if _deliver_once(stl, got):
                export_tag.clear(got["orderId"])
                return
            last = "자르기·올리기를 못 했습니다"
        if attempt < DELIVER_TRIES:
            say(f"  {DELIVER_RETRY_SECONDS}초 뒤 다시 해 봅니다 ({attempt}/{DELIVER_TRIES})")
            time.sleep(DELIVER_RETRY_SECONDS)

    # ★★ 끝내 못 올렸으면 **그 주문에 까닭을 남깁니다.** 전에는 여기서 조용히
    #   끝나, 일꾼이 10분 기다린 뒤 '안 올라왔다' 고만 했습니다.
    if expected:
        from dentbird_macro import Reporter  # noqa: PLC0415
        Reporter(expected, say=say)("stalled", f"내보낸 크라운을 주문에 못 올렸습니다 — {last}")
        export_tag.clear(expected)


def _deliver_once(stl: Path, got: dict) -> bool:
    from deliver import deliver  # noqa: PLC0415
    from orient import DEFAULT_RX, DEFAULT_RY  # noqa: PLC0415

    say(f"  주문 {got['orderId'][:8]} 로 보냅니다")
    WORK.mkdir(parents=True, exist_ok=True)
    # ★★ 각도를 **여기 적지 않습니다** (2026-10-14 에 고침). orient.py 가
    #   한 곳에서 정합니다 — 실제 크라운으로 재서 x135 로 정해 둔 값입니다.
    #   제가 옛 글에 남아 있던 x150/y140 을 손으로 적어 넣었다가, 그 각도로
    #   한 판을 뽑았습니다. 그 각도는 **크라운 안쪽에 서포트가 붙습니다**
    #   (내면 처짐 35.9 대 0.0). 떼기 어렵고 맞춤에 그대로 영향이 갑니다.
    ok = deliver(
        stl, got["orderId"], got["token"], WORK,
        DEFAULT_RX, DEFAULT_RY, say=lambda m: say("  " + m),
    )
    say("  보냈습니다" if ok else "  보내지 못했습니다")
    return ok


#: 다시 뽑기 다시 자르기를 몇 초마다 묻나 (2026-10-23). 폴더 보기(5초)보다 느슨하게
#: ★ 15 → 30 (2026-10-27, Vercel 요청 한도) — 다시 뽑기는 드문 일이라 30초면 충분합니다
RESLICE_POLL_SECONDS = 15
RESLICE_IDLE_SECONDS = 60


#: 한 번만 바꿔 자를 값 (사용자 2026-10-23 "한 번만 0.2mm 로 출력해 줘").
#: ★ 저장소에 이 파일을 두면 서버 PC 가 스스로 갱신으로 받아 **다음 다시 자르기 한 번**에만 씁니다.
#:   쓴 것은 이 PC 의 작은 기록(id)으로 남겨 두 번 안 씁니다. 파일 안 `id` 를 바꾸면 또 한 번.
ONESHOT_FILE = HERE / "oneshot.json"
ONESHOT_USED = STATE / "launcher" / "oneshot_used.txt"


def take_oneshot() -> dict | None:
    """아직 안 쓴 한 번짜리 값이 있으면 꺼내고 '썼다' 고 적습니다. 없으면 None"""
    try:
        got = json.loads(ONESHOT_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    oid = str(got.get("id") or "")
    extra = got.get("process")
    if not oid or not isinstance(extra, dict) or not extra:
        return None
    try:
        if ONESHOT_USED.read_text(encoding="utf-8").strip() == oid:
            return None
    except OSError:
        pass
    try:
        ONESHOT_USED.parent.mkdir(parents=True, exist_ok=True)
        ONESHOT_USED.write_text(oid, encoding="utf-8")
    except OSError:
        return None  # 못 적으면 계속 쓰게 되니 아예 안 씁니다
    return {str(k): v for k, v in extra.items()}


_PROBE_SECRET: dict = {}


def _reslice_gate():
    from probe import Gate  # noqa: PLC0415
    return Gate("reslice")


_RESLICE_GATE = _reslice_gate()


def reslice_once(base: str, token: str) -> bool:
    """
    다시 뽑기를 **다음 자리로 다시 자릅니다** (사용자 2026-10-23 "다시 뽑을 때도 자리 바꿔서").

    ★ 치과가 「다시 뽑기」를 누르면 작업이 '출력 준비(slicing)' 로 돌아갑니다. 여기서
      지난번 올린 놓인 STL 을 받아 plate_slot 다음 칸으로 다시 잘라 올립니다.
    ★ 못 하면 그대로 둡니다 — 3분 안에 아무도 안 잡거나 6분 안에 못 끝내면 서버가
      **옛 출력 파일(같은 자리)** 로 되돌려 출력은 나갑니다. 자리가 같을 뿐 멈추지 않습니다.
    돌려주는 것: 일감이 있었는가
    """
    # ★★ 묻기 전에 DB 에 먼저 (2026-10-27, Vercel Hobby CPU 한도) — probe.py
    if not _RESLICE_GATE.should_ask(_PROBE_SECRET.get("v")):
        return False
    _RESLICE_GATE.asked()
    got = post(f"{base}/api/device/auto-print/next-reslice", {}, token)
    if not got.get("ok"):
        say(f"다시 자르기 묻기 실패: {got.get('error')}")
        return False
    job = got.get("job")
    if not job:
        return False

    order_id = job["orderId"]
    say(f"다시 뽑기 — 주문 {order_id[:8]} 를 다음 자리로 다시 자릅니다")
    WORK.mkdir(parents=True, exist_ok=True)
    stl = WORK / f"{order_id}_다시.stl"
    try:
        with urllib.request.urlopen(job["stlUrl"], timeout=120) as r:
            stl.write_bytes(r.read())
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        say(f"  놓인 STL 을 못 받았습니다 — {e} (서버가 옛 파일로 되돌립니다)")
        return True

    from deliver import deliver  # noqa: PLC0415
    extra = take_oneshot()
    if extra:
        say(f"  이번 한 번만 바꿔 자릅니다 — {extra}")
    ok = deliver(
        stl, order_id, job["token"], WORK, 0.0, 0.0,
        say=lambda m: say("  " + m), reslice_teeth=list(job.get("teeth") or []),
        process_extra=extra,
    )
    say("  다시 잘라 올렸습니다" if ok else "  다시 자르지 못했습니다 (서버가 옛 파일로 되돌립니다)")
    return True


def main() -> int:
    from watch_common import beat, busy, revive, single_instance  # noqa: PLC0415

    # ★★ 둘이 돌면 같은 크라운을 두 번 올립니다 — 이미 누가 돌고 있으면 물러납니다
    from watch_common import ensure_design_key, log_to_crash  # noqa: PLC0415
    ensure_design_key("temp_watch")
    log_to_crash("temp_watch")
    if not single_instance("temp_watch"):
        from watch_common import ALREADY_RUNNING  # noqa: PLC0415
        return ALREADY_RUNNING
    beat("temp_watch")

    if not DESIGN_SETTINGS.is_file():
        say(f"설계 PC 열쇠가 없습니다 — {DESIGN_SETTINGS}")
        return 1

    cfg = json.loads(DESIGN_SETTINGS.read_text(encoding="utf-8"))
    base = cfg.get("base_url", "https://denflow.kr").rstrip("/")
    token = cfg.get("token")
    watch = Path(cfg.get("watch") or (Path.home() / "Downloads"))
    _PROBE_SECRET["v"] = cfg.get("probe_secret")
    words = tuple(cfg.get("design_names") or DESIGN_WORDS)

    if not token:
        say("설정에 기기 열쇠가 없습니다")
        return 1

    # ★★ 뜨기 전에 있던 것은 **이미 본 것**으로 둡니다. 안 그러면 내려받기
    #   폴더에 쌓인 지난 크라운이 켜자마자 줄줄이 출력됩니다.
    # ★★ 다만 **설계 일꾼의 이름표 뒤에 생긴 것은 집습니다** (2026-10-16 점검).
    #   지켜보기가 재시작하는 사이 크라운이 떨어지면 영영 안 올렸습니다.
    import export_tag  # noqa: PLC0415
    tag = export_tag.read()
    since = float(tag["at"]) - 5 if tag else None
    try:
        for p in watch.glob("*.stl"):
            if since is not None and p.stat().st_mtime >= since:
                continue
            seen.add(key_of(p))
    except OSError:
        pass

    say(f"지켜봅니다 — {watch} · 이미 있던 {len(seen)}개는 건너뜁니다"
        + (f" (이름표 {tag['orderId'][:8]} 뒤의 것은 집습니다)" if tag else ""))
    say(f"크라운으로 보는 이름: {'·'.join(words)}")

    next_reslice = 0.0
    while True:
        # ★ 다시 뽑기 다시 자르기 (2026-10-23) — 폴더 보기와 같은 바퀴에서, 15초마다
        if time.time() >= next_reslice:
            from heartbeat import poll_seconds  # noqa: PLC0415
            next_reslice = time.time() + poll_seconds(RESLICE_POLL_SECONDS, RESLICE_IDLE_SECONDS)
            busy("temp_watch", True)
            try:
                reslice_once(base, token)
            except Exception as e:  # noqa: BLE001 — 지켜보기는 안 죽습니다
                say(f"다시 자르기 — 알 수 없는 문제: {e!r}")
            finally:
                busy("temp_watch", False)

        # ★★ 표시와 살리기를 **맨 앞에서** (2026-10-16). 뒤에 두면 폴더를 못 읽는
        #   바퀴에서 건너뛰어, 다른 둘이 죽어도 아무도 안 살렸습니다.
        beat("temp_watch")
        revive("temp_watch", say=say)
        try:
            fresh = [p for p in watch.glob("*.stl") if key_of(p) not in seen]
        except OSError as e:
            say(f"폴더를 못 봤습니다 — {e}")
            time.sleep(BACKOFF_SECONDS)
            continue

        for stl in sorted(fresh, key=lambda p: p.stat().st_mtime):
            seen.add(key_of(stl))
            if not is_design(stl, words):
                say(f"건너뜀 (크라운 이름이 아닙니다): {stl.name}")
                continue
            if not settled(stl):
                seen.discard(key_of(stl))  # 아직 오는 중 — 다음 바퀴에 다시
                continue
            # ★ 하는 동안은 스스로 갱신이 기다립니다 (2026-10-23)
            busy("temp_watch", True)
            try:
                handle(stl, base, token)
            except Exception as e:  # noqa: BLE001 — 지켜보기는 안 죽습니다
                say(f"{stl.name} — 알 수 없는 문제: {e!r}")
            finally:
                busy("temp_watch", False)

        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    raise SystemExit(main())
