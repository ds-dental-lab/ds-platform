# -*- coding: utf-8 -*-
r"""덴트버드 전용 크롬을 띄웁니다 (2026-10-14).

    python dentbird_web.py          띄웁니다 (사람이 한 번 로그인)
    python dentbird_web.py read     지금 떠 있는 화면의 구조를 읽습니다
    python dentbird_web.py shot     화면을 그림으로 뜹니다

★★ **비밀번호를 어디에도 안 적습니다.** 전용 프로필을 하나 두고 사장님이
  **거기서 한 번만 손으로** 로그인하시면, 세션이 그 폴더에 남아 다음부터
  매크로가 그대로 씁니다. DS Core 쪽(dscore.py)은 settings.json 에 평문으로
  적어 두는데, 그건 지금이라면 안 할 방식입니다.

★ 디버그 포트를 열어 둡니다. 그래야 띄워 놓은 그 창에 나중에 **붙어서**
  화면을 읽을 수 있습니다 — 새 창을 띄우면 로그인이 또 필요합니다.

★ 다른 크롬과 **섞이지 않습니다.** 프로필 폴더가 따로라 사장님이 쓰시는
  크롬의 로그인·탭·확장과 무관합니다.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

STATE = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow" / "launcher"

#: 어느 자리의 크롬인가 (2026-12-10).
#:   (비어 있음)  임시치아 설계 — 지금까지의 것. 아무것도 안 바뀝니다
#:   model       최종 보철 확인용 모델 만들기 — **다른 계정, 다른 프로필, 다른 포트**
#: ★ 둘이 같은 창을 만지면 서로 화면을 바꿔 끊깁니다(밤 실행 때 겪음). 그래서 자리를 통째로 나눕니다.
#:   model 자리는 [디자인PC] 에서만 띄웁니다 — 임시치아가 도는 [서버PC] 는 건드리지 않습니다 (사용자 결정).
SEAT = os.environ.get("DENFLOW_DENTBIRD_SEAT", "").strip().lower()


def seat_paths(seat: str) -> tuple[str, int]:
    """자리 이름 → (프로필 폴더 이름, 디버그 포트). 모르는 이름은 임시치아 자리로 보지 않고 멈춥니다"""
    if seat == "":
        return "chrome-dentbird", 9333
    if seat == "model":
        return "chrome-dentbird-model", 9334
    raise SystemExit(f"모르는 자리입니다: {seat!r} (비워 두거나 model)")


_PROFILE_NAME, PORT = seat_paths(SEAT)
PROFILE = STATE / _PROFILE_NAME
HOME_URL = "https://dentbird.com"

CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(os.environ.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe",
]


def chrome() -> Path:
    for p in CHROME_CANDIDATES:
        if p.is_file():
            return p
    raise SystemExit("크롬을 찾지 못했습니다")


#: 밤 실행(batch_review.py)이 도는 동안 설계 일꾼이 새 일감을 잡지 않게 하는 표시 (2026-11-03).
#: 덴트버드는 한 계정이 한 창에서만 일하므로 둘이 같은 전용 크롬을 동시에 만지면 서로 끊깁니다.
BATCH_FLAG = STATE / "batch_running.json"
#: 밤 실행은 건마다 표시를 새로 씁니다. 이보다 오래 안 바뀌었으면 죽은 것으로 보고 무시합니다
BATCH_FLAG_STALE = 40 * 60


#: 마지막 내보내기 때 읽은 남은 횟수 — 일꾼이 서버에 알려 모자라면 센터에 종이 울립니다 (2026-12-02)
QUOTA_FILE = STATE / "dentbird_quota.json"


def quota_after(left, cost) -> int | None:
    """내보내기를 누른 **뒤** 남는 횟수. 남은 횟수를 못 읽었으면(무제한) None"""
    if left is None:
        return None
    try:
        spent = 1 if cost is None else int(cost)
        return max(0, int(left) - spent)
    except (TypeError, ValueError):
        return None


def save_quota(left: int | None, total=None) -> None:
    if left is None:
        return
    try:
        STATE.mkdir(parents=True, exist_ok=True)
        QUOTA_FILE.write_text(json.dumps({"left": int(left), "total": total, "at": time.time()}), encoding="utf-8")
    except OSError:
        pass


def read_quota() -> int | None:
    try:
        return int(json.loads(QUOTA_FILE.read_text(encoding="utf-8"))["left"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def batch_running() -> bool:
    try:
        return BATCH_FLAG.is_file() and time.time() - BATCH_FLAG.stat().st_mtime < BATCH_FLAG_STALE
    except OSError:
        return False


#: 설계 일꾼이 '덴플로우 주문이 와 있다' 고 남기는 표시 (2026-11-04). 밤 실행은 건 사이마다 보고 크롬을 내줍니다.
WORKER_WANTS = STATE / "worker_wants.json"
#: 일꾼이 죽어 표시가 남았을 때 — 이보다 오래된 표시는 무시합니다(일꾼 한 건은 길어야 15분)
WORKER_WANTS_STALE = 30 * 60


def worker_wants() -> bool:
    try:
        return WORKER_WANTS.is_file() and time.time() - WORKER_WANTS.stat().st_mtime < WORKER_WANTS_STALE
    except OSError:
        return False


#: 전용 창이 이만큼 꺼져 있으면 센터에 알립니다. 재부팅 직후 창이 뜨기 전의 잠깐은 넘깁니다
WINDOW_OFF_ALERT_SECONDS = 180


def window_word(off_since: float, now: float) -> str:
    """
    전용 창이 없을 때 상태판에 적을 말 (2026-11-26).

    ★ 서버는 **'창 꺼짐' 으로 시작하는 말**을 처음 본 순간 센터에 알립니다(domain/device-health).
      3분이 안 됐으면 그냥 '꺼짐' — 일꾼이 막 켜져 창을 띄우는 중일 수 있습니다.
    """
    if off_since and now - off_since >= WINDOW_OFF_ALERT_SECONDS:
        return "창 꺼짐 — 덴트버드 전용 창이 없습니다 (다음 주문에 다시 띄웁니다)"
    return "꺼짐"


def alive() -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/version", timeout=2):
            return True
    except Exception:  # noqa: BLE001
        return False


def allow_multi_downloads(profile: Path) -> bool:
    """
    전용 프로필에 ai.dentbird.com 의 **'여러 파일 자동 다운로드' 허용**을 미리 적어 둡니다 (2026-10-22).

    ★ 왜 — 새 PC(서버 PC)에서 첫 내보내기가 "전용 크롬에서 허용해 주세요" 로 섰습니다. 사람이
      chrome://settings 에 들어가 한 번 켜야 했던 설정인데, 그러면 PC 마다 손이 갑니다.
      크롬은 Preferences 파일을 **켤 때** 읽으니, 띄우기 전에 적어 두면 처음부터 허용입니다.
    ★ 크롬이 떠 있는 동안은 안 건드립니다 — 켜진 크롬이 자기 걸로 덮어씁니다. open_browser 는
      alive() 가 아닐 때만 여기로 옵니다.
    """
    pref = profile / "Default" / "Preferences"
    try:
        data = json.loads(pref.read_text(encoding="utf-8")) if pref.is_file() else {}
    except (OSError, ValueError):
        data = {}
    ex = (data.setdefault("profile", {}).setdefault("content_settings", {})
          .setdefault("exceptions", {}).setdefault("automatic_downloads", {}))
    key = "https://ai.dentbird.com:443,*"
    if ex.get(key, {}).get("setting") == 1:
        return False
    ex[key] = {"setting": 1}
    try:
        pref.parent.mkdir(parents=True, exist_ok=True)
        pref.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        print("전용 크롬에 '여러 파일 다운로드' 허용을 적어 두었습니다")
        return True
    except OSError as e:
        print(f"다운로드 허용을 못 적었습니다 — {e}")
        return False


def open_browser(url: str, background: bool = False) -> None:
    """전용 크롬을 띄웁니다. background=True 면 뜬 뒤 바로 **최소화** 합니다.

    ★ 왜 — 일꾼이 띄운 창이 디자이너 화면 한가운데 떴습니다 (사용자 2026-10-19
      "덴트버드 크롬창이 계속 뜨네"). 자동화는 최소화한 채로도 돕니다
      (keep_awake 실측 2026-10-15) — 사람 눈에 띌 까닭이 없습니다.
    """
    if alive():
        print(f"이미 떠 있습니다 (포트 {PORT})")
        return

    PROFILE.mkdir(parents=True, exist_ok=True)
    allow_multi_downloads(PROFILE)
    # ★ 떼어서 — 크롬이 일꾼의 crash.txt 를 물려받아 잠그던 것 (spawn.py, 2026-10-16)
    from spawn import detached  # noqa: PLC0415
    detached(
        [
            str(chrome()),
            f"--user-data-dir={PROFILE}",
            f"--remote-debugging-port={PORT}",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1500,1000",
            # ★ 가려지거나 내려놓은 창도 쉬지 않게 (2026-10-15 실측 — attach() 설명)
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--disable-background-timer-throttling",
            "--disable-features=CalculateNativeWinOcclusion",
            url,
        ],
    )
    for _ in range(30):
        if alive():
            print(f"띄웠습니다 — 프로필 {PROFILE}")
            print("그 창에서 한 번 로그인해 주세요. 비밀번호는 아무 데도 안 적힙니다.")
            # ★ background 여도 **최소화하지 않습니다** (2026-10-21). 서버 PC 에서 최소화한
            #   채로 도구 막대가 안 떠 멈췄습니다(zzz 건). 10/15 실측은 디자인 PC(엔비디아)였고
            #   서버 PC 는 내장 그래픽이라 같다고 볼 수 없습니다. 서버 PC 는 보는 사람이 없어
            #   창이 떠 있어도 거슬릴 것이 없고, 붙을 때마다 keep_awake 가 최소화를 풉니다.
            return
        time.sleep(1)
    print("띄웠지만 디버그 포트가 안 열렸습니다")


def minimize() -> None:
    """떠 있는 전용 창을 작업표시줄로 내립니다 — 못 하면 그냥 둡니다"""
    try:
        d = attach()
        d.minimize_window()
        d.quit()  # 붙었던 드라이버만 끝냅니다 — 크롬은 그대로 남습니다
    except Exception:  # noqa: BLE001
        pass


def driver_reason(error: BaseException) -> str:
    """크롬 조종 프로그램(크롬드라이버)을 못 구한 까닭을 사람 말로 — 오류와 그 원인 사슬을 다 봅니다"""
    chain, e = [], error
    while e is not None and len(chain) < 6:
        chain.append(e)
        e = e.__cause__ or e.__context__
    for e in chain:
        # ★ 2026-11-11 시연 — 새로 깐 윈도우가 며칠 뒤 스스로 켠 '스마트 앱 컨트롤' 이 selenium-manager.exe 를 막음
        if getattr(e, "winerror", None) == 4551 or "4551" in str(e):
            return ("윈도우 보안(스마트 앱 컨트롤)이 크롬 조종 프로그램을 막았습니다 — "
                    "서버 PC 의 Windows 보안 → 앱 및 브라우저 컨트롤 → 스마트 앱 컨트롤을 봐 주세요")
    first = (str(chain[-1]) or type(chain[-1]).__name__).strip().splitlines()[0][:120]
    return f"크롬 조종 프로그램을 못 구했습니다 — {first}"


def driver_problem() -> str | None:
    """
    크롬에 **붙을 수 있는 상태인가** — 붙지 않고 봅니다 (2026-11-11).

    ★ 왜 — 붙는 데 쓰는 보조 프로그램을 윈도우가 막았는데, 상태판은 '켜짐 · 대기' 였고 주문이 와서야
      (그것도 치과 시연 자리에서) 알았습니다. 셀레니움이 붙을 때 맨 먼저 하는 '드라이버 구하기' 만
      따로 해 봅니다. 창을 건드리지 않아 앞으로 튀어나오지 않습니다.
    ★ 확인 자체를 못 하면(셀레니움 판이 달라 이 길이 없음) None — 모르는 것을 문제라고 하지 않습니다.
    """
    try:
        from selenium.webdriver.common.selenium_manager import SeleniumManager  # noqa: PLC0415
        run = SeleniumManager().binary_paths
    except Exception:  # noqa: BLE001
        return None
    try:
        got = run(["--browser", "chrome"])
    except Exception as e:  # noqa: BLE001
        return driver_reason(e)
    if not (got or {}).get("driver_path"):
        return "크롬 조종 프로그램을 못 구했습니다 — 경로가 비어 있습니다"
    return None


def attach():
    """떠 있는 창에 붙습니다 — 새로 띄우지 않습니다"""
    from selenium import webdriver  # noqa: PLC0415
    from selenium.webdriver.chrome.options import Options  # noqa: PLC0415

    from selenium.webdriver.chrome.service import Service  # noqa: PLC0415

    opts = Options()
    opts.add_experimental_option("debuggerAddress", f"127.0.0.1:{PORT}")
    # ★★ 크롬드라이버의 출력을 버립니다 (2026-10-16). 그냥 띄우면 부른 쪽의 표준
    #   출력(= 시작프로그램이 연 crash.txt)을 물려받아 쥐고 있습니다. 부른 쪽이
    #   죽으면 드라이버는 고아로 남아 계속 쥐고, 시작프로그램은 그 파일을 못 열어
    #   일꾼을 **조용히 못 띄웠습니다** (Restart Manager 로 확인한 범인).
    import subprocess  # noqa: PLC0415
    service = Service(log_output=subprocess.DEVNULL, popen_kw={"close_fds": True})
    d = webdriver.Chrome(options=opts, service=service)
    # ★★ **진짜 덴트버드 페이지로 먼저 옮겨 갑니다** (2026-10-16). 다시 로그인하고
    #   나면 크롬 안에 주소 없는 대상(type=other)이 하나 생기고, 셀레니움이 그쪽을
    #   잡으면 첫 명령에서 2분 걸린 뒤 연결째 끊겼습니다(어제·오늘 두 번). 크롬이
    #   직접 알려 주는 page 목록에서 덴트버드 것을 골라 그 창으로 갑니다.
    # ★★ 단, **이미 그 창이면 옮기지 않습니다** (2026-10-16). 옮기기(switch)는 크롬
    #   창을 맨 앞으로 끌어와서, 일꾼이 붙을 때마다 디자이너 화면 위로 덴트버드가
    #   튀어나왔습니다.
    target = dentbird_page_id()
    try:
        here = d.current_window_handle
    except Exception:  # noqa: BLE001
        here = None
    if target and here != target and target in d.window_handles:
        d.switch_to.window(target)
    keep_awake(d)
    return d


def dentbird_page_id() -> str | None:
    """크롬이 아는 탭 중 덴트버드 페이지의 id (= 셀레니움 창 이름)"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=3) as r:
            tabs = json.loads(r.read().decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        return None
    pages = [t for t in tabs if t.get("type") == "page" and "dentbird.com" in t.get("url", "")]
    # 설계 화면(ai.dentbird.com)을 먼저, 없으면 아무 덴트버드 페이지
    pages.sort(key=lambda t: "ai.dentbird.com" not in t.get("url", ""))
    return pages[0]["id"] if pages else None


def page_snapshot(reload: bool = False, timeout: float = 8.0) -> tuple[str, str] | None:
    """
    덴트버드 탭의 **주소와 글자**를 읽습니다 — 셀레니움으로 붙지 않습니다 (2026-10-23).

    ★ 왜 — 다른 PC 에서 같은 계정으로 로그인하면 이 창이 끊기는데("Multiple login
      detected"), 상태 보고는 탭 주소만 봐서 '켜짐' 으로 남았습니다. 주문이 와서야
      알았습니다. 셀레니움으로 붙으면 창이 앞으로 튀어나와서(2026-10-16) 평소에는
      못 붙었습니다. 크롬 개발자 연결(웹소켓)로 **글자만** 읽으면 창은 그대로입니다.
    ★ reload=True 면 먼저 새로 고칩니다 — 가만히 있는 화면은 세션이 끊긴 것을
      다음 요청 때에야 알 수 있습니다. 일감이 없을 때만 부릅니다.
    돌려주는 것: (주소, 글자 앞부분) · 덴트버드 탭이 없거나 못 읽으면 None
    """
    import websocket  # noqa: PLC0415 — selenium 이 함께 깔아 둡니다

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=3) as r:
            tabs = json.loads(r.read().decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        return None
    pages = [
        t for t in tabs
        if t.get("type") == "page" and t.get("webSocketDebuggerUrl")
        and ("dentbird.com" in t.get("url", "") or "accounts-highdental" in t.get("url", ""))
    ]
    if not pages:
        return None
    pages.sort(key=lambda t: "ai.dentbird.com" not in t.get("url", ""))

    ws = None
    try:
        # ★ Origin 을 안 보냅니다 — 크롬 111+ 는 Origin 이 붙은 연결을 막습니다
        ws = websocket.create_connection(pages[0]["webSocketDebuggerUrl"], timeout=timeout, suppress_origin=True)
        seq = 0

        def call(method: str, params: dict | None = None) -> dict:
            nonlocal seq
            seq += 1
            ws.send(json.dumps({"id": seq, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(ws.recv())
                if msg.get("id") == seq:
                    return msg.get("result") or {}

        # 숨은 창이라도 깨워 둡니다 (keep_awake 와 같은 것)
        call("Page.setWebLifecycleState", {"state": "active"})
        if reload:
            call("Page.reload", {"ignoreCache": False})
            time.sleep(12)
        got = call("Runtime.evaluate", {
            "expression": "JSON.stringify({u: location.href, t: ((document.body && document.body.innerText) || '').slice(0, 6000)})",
            "returnByValue": True,
        })
        value = json.loads(((got.get("result") or {}).get("value")) or "{}")
        return str(value.get("u", "")), str(value.get("t", ""))
    except Exception:  # noqa: BLE001 — 못 읽은 것은 '모름' 입니다. 풀렸다고 단정하지 않습니다
        return None
    finally:
        if ws is not None:
            try:
                ws.close()
            except Exception:  # noqa: BLE001
                pass


def keep_awake(d) -> None:
    """창이 가려져도, 작업표시줄로 내려놔도 덴트버드가 일하게 합니다

    ★★★ **창을 클릭해야 움직였습니다** (사용자 2026-10-15). 재 보니 덴트버드
      창이 **다른 창 뒤에 있기만 해도** 크롬이 그 쪽을 '숨김' 으로 보고
      화면 그리기를 0 번(2초), 타이머를 1초에 한 번으로 줄였습니다.
      덴트버드는 3D(WebGL) 라 그리기가 멈추면 분류·분석도 멈춥니다 —
      '분류하고 있습니다' 가 몇 분씩 서 있던 것도 아마 이것입니다.
    ★ 이 두 명령을 걸자 **최소화한 채로** 그리기 241 번·타이머 정상이
      됐습니다. 붙는 세션에만 걸리므로 붙을 때마다 다시 겁니다.
    """
    d.execute_cdp_cmd("Emulation.setFocusEmulationEnabled", {"enabled": True})
    d.execute_cdp_cmd("Page.setWebLifecycleState", {"state": "active"})
    unminimize(d)


def unminimize(d) -> str:
    """창이 작업표시줄에 내려가 있으면 **앞으로 끌어오지 않고** 보통 크기로 되돌립니다 (2026-10-21).

    ★ 왜 — 최소화된 창은 크롬이 '안 보임' 으로 봐서 WebGL 그리기가 서고, 덴트버드 도구
      막대가 안 뜨는 쪽으로 의심됩니다(서버 PC zzz 건). 되돌리기만 하고 활성화는 안 합니다.
    돌려주는 값: 되돌린 뒤의 창 상태(normal·minimized·…) 또는 '모름'.
    """
    try:
        win = d.execute_cdp_cmd("Browser.getWindowForTarget", {})
        state = (win.get("bounds") or {}).get("windowState", "")
        if state == "minimized":
            d.execute_cdp_cmd("Browser.setWindowBounds", {"windowId": win["windowId"], "bounds": {"windowState": "normal"}})
            win = d.execute_cdp_cmd("Browser.getWindowForTarget", {})
            state = (win.get("bounds") or {}).get("windowState", "")
        return state or "모름"
    except Exception:  # noqa: BLE001
        return "모름"


def window_report(d) -> str:
    """멈췄을 때 남길 창 사정 한 줄 — 창 상태·보임·크기 (2026-10-21)."""
    try:
        state = (d.execute_cdp_cmd("Browser.getWindowForTarget", {}).get("bounds") or {}).get("windowState", "?")
    except Exception:  # noqa: BLE001
        state = "?"
    try:
        vis, w, h = d.execute_script("return [document.visibilityState, innerWidth, innerHeight]")
    except Exception:  # noqa: BLE001
        vis, w, h = "?", "?", "?"
    return f"창 {state} · 보임 {vis} · 화면 {w}x{h}"


def snapshot(d, tag: str) -> str:
    """지금 화면을 logs/ 에 그림으로 남깁니다. 돌려주는 값은 파일 이름(못 남기면 빈 글)."""
    try:
        folder = STATE / "logs"
        folder.mkdir(parents=True, exist_ok=True)
        name = f"dentbird-{tag}-{time.strftime('%Y%m%d-%H%M%S')}.png"
        d.get_screenshot_as_file(str(folder / name))
        return name
    except Exception:  # noqa: BLE001
        return ""


#: 화면에서 사람이 누르는 것들만 추립니다 — 전부 뜨면 글이 묻힙니다
OUTLINE_JS = r"""
const label = el => {
  const t = (el.innerText || el.value || '').trim();
  if (t) return t.slice(0, 60);
  // ★ 아이콘 단추는 글자가 없습니다. MUI 는 svg 에 data-testid 를 붙여 줍니다
  //   (AddIcon·SearchIcon…) — 그게 사실상 이름입니다.
  const svg = el.querySelector('svg[data-testid]');
  const alt = el.getAttribute('aria-label') || el.getAttribute('title')
            || el.getAttribute('placeholder') || el.getAttribute('data-testid')
            || (svg ? svg.getAttribute('data-testid') : '');
  return (alt || '').trim().slice(0, 60);
};
const out = [];
const seen = new Set();
document.querySelectorAll('button,a,input,select,textarea,[role=button],[role=tab],[role=menuitem]').forEach(el => {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  const name = label(el);
  const key = el.tagName + '|' + name + '|' + Math.round(r.top);
  if (seen.has(key)) return;
  seen.add(key);
  out.push({
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type') || '',
    label: name,
    id: el.id || '',
    testid: el.getAttribute('data-testid') || '',
    at: [Math.round(r.left), Math.round(r.top)],
  });
});
// ★ 화면에 보이는 글도 조금 가져옵니다 — 단추만 봐서는 어느 화면인지 모릅니다
const text = (document.body.innerText || '').split('\n')
  .map(s => s.trim()).filter(Boolean).slice(0, 40);
return { url: location.href, title: document.title, items: out.slice(0, 90), text };
"""


def read() -> None:
    if not alive():
        raise SystemExit("떠 있는 창이 없습니다 — 먼저 그냥 돌려서 띄워 주세요")
    d = attach()
    got = d.execute_script(OUTLINE_JS)
    print(f"주소: {got['url']}")
    print(f"제목: {got['title']}")
    print(f"누를 수 있는 것 {len(got['items'])}개")
    for i in got["items"]:
        where = f"({i['at'][0]},{i['at'][1]})"
        tid = f" [{i['testid']}]" if i["testid"] else ""
        print(f"  {i['tag']:7} {where:>12}  {i['label']!r}{tid}")
    print("--- 화면에 보이는 글 ---")
    for line in got.get("text", []):
        print(f"  {line}")


#: 글자로 눌러 봅니다 — 자리(좌표)로 누르면 화면이 조금만 바뀌어도 엉뚱한
#: 것을 누릅니다. 글자는 화면이 바뀌어도 웬만하면 그대로입니다.
CLICK_JS = r"""
const want = arguments[0].trim();
const nodes = [...document.querySelectorAll('button,a,[role=button],[role=tab],li,div')];
const hit = nodes.filter(el => {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const t = (el.innerText || el.getAttribute('aria-label') || '').trim();
  return t === want || (t.includes(want) && t.length < want.length + 25);
});
if (!hit.length) return { ok: false, why: '그런 글자가 없습니다' };
// ★ 가장 안쪽 것을 누릅니다 — 바깥 상자를 누르면 아무 일도 안 납니다
const el = hit.reduce((a, b) => (a.contains(b) ? b : a));
el.scrollIntoView({ block: 'center' });
el.click();
return { ok: true, tag: el.tagName, text: (el.innerText || '').trim().slice(0, 40) };
"""


def click(what: str) -> None:
    if not alive():
        raise SystemExit("떠 있는 창이 없습니다")
    d = attach()
    got = d.execute_script(CLICK_JS, what)
    print(f"눌렀습니다: {got}" if got.get("ok") else f"못 눌렀습니다: {got.get('why')}")


def shot() -> None:
    if not alive():
        raise SystemExit("떠 있는 창이 없습니다")
    d = attach()
    out = STATE / ("dentbird-모델-화면.png" if SEAT == "model" else "dentbird-화면.png")
    d.save_screenshot(str(out))
    print(f"떴습니다: {out}")


def main() -> int:
    what = sys.argv[1] if len(sys.argv) > 1 else "open"
    if what == "read":
        read()
    elif what == "click":
        click(" ".join(sys.argv[2:]))
    elif what == "shot":
        shot()
    else:
        open_browser(sys.argv[2] if len(sys.argv) > 2 else HOME_URL)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


def reap_drivers() -> int:
    """고아 크롬드라이버를 끕니다 — 일꾼이 켜질 때 한 번 (2026-10-16)

    ★ 일꾼이 죽으면 그가 붙을 때 띄운 크롬드라이버가 남습니다. 이 PC 에서
      크롬드라이버를 쓰는 것은 일꾼뿐이라, 켜질 때 남은 것은 다 고아입니다.
    """
    r = subprocess.run(
        ["taskkill", "/F", "/IM", "chromedriver.exe"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        creationflags=0x08000000,  # 창 없이
    )
    return r.stdout.count(b"PID") if r.returncode == 0 else 0
