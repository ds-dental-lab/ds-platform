# -*- coding: utf-8 -*-
r"""모델 만들기 — 덴트버드 모델러로 최종 보철 확인용 모델을 만들어 STL 로 받습니다 (2026-12-10).

    python model_make.py <이름> <상악.ply> <하악.ply> <놓을 폴더>

★ 순서는 사용자와 손으로 한 바퀴 돌며 받아 적은 것입니다 (2026-12-10, 뽑아서 "잘 맞아"):
    새 케이스 → 스캔 올리기 → 「디자인」 → (새 탭) 빠른 설정 「전체 작동 모델」 → 「적용」
    → 다이: 분리된 다이 · 다이 갭 0.1 → 「적용」 → 「생성」 → 「내보내기」 → STL 셋
★ 자리는 model 입니다 — 프로필 chrome-dentbird-model, 포트 9334. 임시치아 쪽 크롬(9333)은
  건드리지 않습니다. [디자인PC] 에서만 돕니다.
★ **이름은 주문번호** 를 넣습니다. 덴트버드가 케이스 이름을 모델 옆면과 파일 이름에 그대로
  찍습니다 — 환자 이름을 넣으면 출력물에 남습니다.
★ 어디서 멈추든 까닭을 말하고 멈춥니다. 조용히 넘어가지 않습니다.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import time
import urllib.request
from pathlib import Path

os.environ["DENFLOW_DENTBIRD_SEAT"] = "model"

import dentbird_web  # noqa: E402  (자리를 정한 뒤에 불러야 합니다)

NEW_URL = "https://ai.dentbird.com/modeler/new"

#: 사용자가 정한 값 (2026-12-10). 다이 갭은 뽑아 보고 안 맞으면 사용자가 다시 알려 주기로 했습니다
PRESET = "전체 작동 모델"
DIE_GAP_MM = "0.1"

STEP = 2
#: 올린 스캔이 창에 뜰 때까지
UPLOAD_SECONDS = 300
#: 생성이 끝날 때까지 — 손으로 할 때 재지 못했습니다. 넉넉히 둡니다
GENERATE_SECONDS = 600
#: 내려받은 파일이 다 내려앉을 때까지
DOWNLOAD_SECONDS = 180


class Stop(Exception):
    """사람이 봐야 하는 멈춤"""


# ---------- 순수 함수 (테스트로 잠급니다) ----------

def safe_name(name: str) -> str:
    """케이스 이름 — 글자·숫자·-_ 만. 모델 옆면에 새겨지고 파일 이름이 됩니다"""
    s = re.sub(r"[^0-9A-Za-z_-]+", "-", name.strip()).strip("-")
    if not s:
        raise Stop("케이스 이름이 비었습니다")
    return s[:40]


def export_kind(file_name: str, case: str) -> str | None:
    """내려받은 파일이 이 케이스의 무엇인가 — upper · lower · die-<치아> · None(남의 것)"""
    if not file_name.lower().endswith(".stl") or not file_name.startswith(case + "_"):
        return None
    rest = re.sub(r" \(\d+\)(?=\.stl$)", "", file_name[len(case) + 1:], flags=re.I)
    if rest.startswith("upper-Base"):
        return "upper"
    if rest.startswith("lower-Base"):
        return "lower"
    m = re.fullmatch(r"(\d{2})-die\.stl", rest, flags=re.I)
    return f"die-{m.group(1)}" if m else None


def complete(kinds: set[str]) -> bool:
    """위아래 모델과 다이 하나 이상이 다 왔는가"""
    return {"upper", "lower"} <= kinds and any(k.startswith("die-") for k in kinds)


# ---------- 화면 ----------

def _tabs() -> list[dict]:
    with urllib.request.urlopen(f"http://127.0.0.1:{dentbird_web.PORT}/json/list", timeout=3) as r:
        return [t for t in json.loads(r.read().decode("utf-8", "replace")) if t.get("type") == "page"]


def _text(d) -> str:
    return d.execute_script("return document.body.innerText || '';")


def _has(d, testid: str) -> bool:
    return bool(d.find_elements("css selector", f"[data-testid='{testid}']"))


def _enabled(d, testid: str) -> bool:
    els = d.find_elements("css selector", f"[data-testid='{testid}']")
    return bool(els) and els[0].is_enabled()


def _click(d, testid: str) -> None:
    els = d.find_elements("css selector", f"[data-testid='{testid}']")
    if not els:
        raise Stop(f"단추를 못 찾았습니다: {testid}")
    if not els[0].is_enabled():
        raise Stop(f"단추가 꺼져 있습니다: {testid}")
    d.execute_script("arguments[0].click();", els[0])


def _click_text(d, word: str, tags: str = "button,li") -> None:
    ok = d.execute_script(
        "const w=arguments[0];const n=[...document.querySelectorAll(arguments[1])]"
        ".filter(e=>(e.innerText||'').trim()===w&&e.getBoundingClientRect().width>2);"
        "if(!n.length)return false;n[n.length-1].click();return true;",
        word, tags,
    )
    if not ok:
        raise Stop(f"'{word}' 를 못 찾았습니다")


#: 덴트버드가 스스로 내는 오류 창의 말 — 보이면 기다리지 않고 바로 멈춥니다
#: ★ "모델 생성 실패" 를 더함 (2026-12-10 실제 주문 — 설계 서비스가 "메시 생성 오류" 창을 띄웠는데
#:   이 낱말을 몰라 10분을 말없이 기다렸음. 사람에게는 눌러도 아무 일이 없는 것으로 보였음)
TROUBLE = ("문제가 발생했습니다", "세션 만료", "모델 생성 실패")


def _wait(what: str, seconds: int, test, d=None) -> None:
    for _ in range(max(1, seconds // STEP)):
        if test():
            return
        if d is not None:
            seen = _text(d)
            for word in TROUBLE:
                if word in seen:
                    raise Stop(f"{what} — 덴트버드가 '{word}' 창을 띄웠습니다")
        time.sleep(STEP)
    raise Stop(f"{what} — {seconds}초 넘게 기다렸습니다")


def _set_input(d, el, value: str) -> None:
    d.execute_script(
        "const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;"
        "s.call(arguments[0],arguments[1]);"
        "arguments[0].dispatchEvent(new Event('input',{bubbles:true}));"
        "arguments[0].dispatchEvent(new Event('change',{bubbles:true}));",
        el, value,
    )


def _die_gap(d):
    """다이 갭 슬라이더 — 둘레 글에 '다이 갭' 이 있는 range 하나"""
    found = d.execute_script(
        "return [...document.querySelectorAll('input[type=range]')].filter(el=>{let p=el;"
        "for(let i=0;i<5&&p;i++){p=p.parentElement;const t=p&&p.innerText||'';"
        "if(/다이 갭/.test(t)&&!/디칭/.test(t))return true;if(/디칭/.test(t))return false;}return false;});"
    )
    if len(found) != 1:
        raise Stop(f"다이 갭 칸을 하나로 못 집었습니다 ({len(found)}개)")
    return found[0]


def _press_export(d) -> None:
    """내보내기 창의 「내보내기」를 누릅니다.

    ★ 이 창은 **안쪽 틀(iframe, cloud/module.html)** 에 뜹니다 (2026-12-10 첫 실행에서 찾음).
      바깥 화면의 글에는 안 잡혀 "창이 안 떴습니다" 로 멈췄습니다. 틀 안으로 들어가서 봅니다.
    """
    def inside() -> bool:
        d.switch_to.default_content()
        for f in d.find_elements("css selector", "iframe"):
            if "module.html" not in (f.get_attribute("src") or ""):
                continue
            d.switch_to.frame(f)
            if "데이터 선택" in _text(d):
                return True
            d.switch_to.default_content()
        return False
    try:
        _wait("내보내기 창이 안 떴습니다", 30, inside)
        if "원본" not in _text(d):
            raise Stop("내보내기 포맷이 「원본」이 아닙니다 — 화면이 바뀐 것 같습니다")
        ok = d.execute_script(
            "const n=[...document.querySelectorAll('button')].filter(e=>(e.innerText||'').trim()==='내보내기'"
            "&&e.getBoundingClientRect().width>2&&!e.disabled);"
            "if(n.length!==1)return n.length;n[0].click();return true;"
        )
        if ok is not True:
            raise Stop(f"내보내기 창의 단추를 하나로 못 집었습니다 ({ok})")
    finally:
        d.switch_to.default_content()


#: 멈춘 순간의 화면 — 까닭을 나중에 볼 수 있게 (2026-12-10, 생성이 10분 서 있던 날 볼 것이 없었음)
STOP_SHOT = dentbird_web.STATE / "모델-멈춘-화면.png"
#: 멈추면서 남겨 둔 탭들 — 다음에 누를 때 닫습니다
LEFT_TABS = dentbird_web.STATE / "모델-남긴-탭.json"


def leftover(noted: list[str], open_ids: list[str]) -> list[str]:
    """닫을 탭 — 적어 둔 것 가운데 아직 열려 있는 것. 창이 통째로 닫히지 않게 하나는 남깁니다"""
    close = [i for i in open_ids if i in set(noted)]
    return close[:-1] if len(close) == len(open_ids) else close


def _note_left(ids: list[str]) -> None:
    try:
        old = json.loads(LEFT_TABS.read_text(encoding="utf-8")) if LEFT_TABS.exists() else []
        LEFT_TABS.write_text(json.dumps(sorted(set(old) | set(ids))), encoding="utf-8")
    except (OSError, ValueError):
        pass


def _close_left() -> int:
    """★ 지난번에 멈추며 남긴 탭을 닫습니다 (사용자 2026-12-10 "한 번 처리했던 거는 꺼 줘 — 탭 여러 개
    켜니까 오류 나는 것 같아"). 멈춘 화면은 사람이 이어서 하라고 남기지만, 다음 주문을 누를 때는 볼 일이
    끝난 것입니다. **내가 적어 둔 탭만** 닫습니다 — 사람이 연 탭은 그대로 둡니다."""
    try:
        noted = json.loads(LEFT_TABS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0
    n = 0
    try:
        for i in leftover(noted, [t["id"] for t in _tabs() if t.get("type") == "page"]):
            with urllib.request.urlopen(f"http://127.0.0.1:{dentbird_web.PORT}/json/close/{i}", timeout=3):
                n += 1
        LEFT_TABS.unlink(missing_ok=True)
    except OSError:
        pass
    return n


def _keep_shot(d) -> None:
    try:
        d.switch_to.default_content()
        d.save_screenshot(str(STOP_SHOT))
    except Exception:  # noqa: BLE001
        pass


def _move_aside(d):
    """일하는 동안 창을 **화면 밖으로** 옮깁니다. 돌려놓을 자리를 돌려줍니다.

    ★ 왜 — 탭을 열고 옮길 때마다 크롬이 맨 앞으로 나와 하던 일을 가로막았습니다
      (사용자 2026-12-10 "자꾸 크롬창이 떠서 내가 할 수 있는 방법이 없어").
    ★ 최소화가 아니라 **옮기기** 입니다. 내려놓은 창은 3D 를 안 그리는 PC 가 있었습니다
      (dentbird_web.open_browser 의 2026-10-21 기록). 화면 밖의 창은 떠 있는 창입니다.
    """
    try:
        w = d.execute_cdp_cmd("Browser.getWindowForTarget", {})
        d.execute_cdp_cmd("Browser.setWindowBounds", {"windowId": w["windowId"], "bounds": {"windowState": "normal"}})
        d.execute_cdp_cmd("Browser.setWindowBounds", {"windowId": w["windowId"], "bounds": {"left": -4000, "top": 0, "width": 1500, "height": 1000}})
        return w
    except Exception:  # noqa: BLE001
        return None


def _move_back(d, aside) -> None:
    if not aside:
        return
    try:
        b = aside.get("bounds", {})
        left = b.get("left", 80) if b.get("left", 0) > -3000 else 80  # 밖에 있던 것을 기억했다면 안으로
        d.execute_cdp_cmd("Browser.setWindowBounds", {"windowId": aside["windowId"], "bounds": {
            "left": left, "top": max(0, b.get("top", 60)), "width": b.get("width", 1500), "height": b.get("height", 1000)}})
    except Exception:  # noqa: BLE001
        pass


def make(name: str, upper: Path, lower: Path, out: Path, say=print, downloads: Path | None = None) -> list[Path]:
    """모델을 만들어 out 에 놓고, 놓은 파일들을 돌려줍니다"""
    case = safe_name(name)
    for p in (upper, lower):
        if not p.is_file():
            raise Stop(f"스캔이 없습니다: {p.name}")
    if not dentbird_web.alive():
        # ★ 꺼져 있으면 **스스로 띄웁니다** (2026-12-10 실제 단추 첫날 — PC 를 켠 뒤 모델용 크롬이 안 떠
        #   있어 멈췄음). 로그인은 그 크롬의 프로필에 남아 있어 대개 그대로 이어집니다. 끊겨 있으면
        #   아래에서 멈추고, 그 창에 로그인 화면이 남습니다.
        say("모델용 크롬을 띄우는 중")
        dentbird_web.open_browser("https://ai.dentbird.com/modeler/new")
        if not dentbird_web.alive():
            raise Stop("모델용 크롬을 띄우지 못했습니다 — 다시 눌러 주세요")
        time.sleep(4)
    downloads = downloads or (Path.home() / "Downloads")
    started = time.time()

    _close_left()
    d = dentbird_web.attach()
    before = {t["id"] for t in _tabs()}
    home = d.current_window_handle
    aside = _move_aside(d)
    mine: list[str] = []
    try:
        placed = _make(d, before, case, upper, lower, out, say, downloads, started, mine)
    except Stop:
        # ★ 멈추면 **탭을 그대로 둡니다** (2026-12-10 첫 실전). "손으로 찍어 주세요" 라고 해 놓고 탭을
        #   닫아 버려, 사람이 이어서 할 화면이 없었습니다. 창도 제자리로 돌려놓습니다.
        _keep_shot(d)
        _move_back(d, aside)
        _note_left([h for h in mine if h != home])  # 원래 있던 탭은 안 적습니다
        raise
    except BaseException:
        _move_back(d, aside)  # 예상 못 한 오류에도 창은 돌려놓습니다
        raise
    else:
        _move_back(d, aside)
        # ★ **내가 연 탭만** 닫습니다 — 누를 때마다 탭이 쌓이지 않게. 원래 있던 탭도, 도는 동안
        #   사람이 그 크롬에서 연 탭도 그대로 둡니다 (사용자 2026-12-10 "내가 사용하는 건 쓰게 해야지")
        try:
            for h in list(d.window_handles):
                if h in mine and h != home:
                    d.switch_to.window(h)
                    d.close()
            d.switch_to.window(home)
        except Exception:  # noqa: BLE001
            pass
        return placed


def _make(d, before, case, upper, lower, out, say, downloads, started, mine) -> list[Path]:
    # ★ 올리는 파일 이름을 **케이스 이름으로 바꿉니다** (2026-12-10). 스캐너가 지은 이름에는 환자 이름이
    #   들어 있고, 덴트버드 화면에 그대로 남습니다. 손으로 통과한 것도 이름을 바꾼 파일이었습니다.
    stage = upper.parent / "_model_upload"
    shutil.rmtree(stage, ignore_errors=True)
    stage.mkdir(parents=True)
    up2 = stage / f"{case}-maxillary{upper.suffix.lower()}"
    lo2 = stage / f"{case}-mandibular{lower.suffix.lower()}"
    shutil.copyfile(upper, up2)
    shutil.copyfile(lower, lo2)
    upper, lower = up2, lo2

    d.switch_to.new_window("tab")
    mine.append(d.current_window_handle)
    d.get(NEW_URL)
    time.sleep(3)
    if "accounts.dentbird.com" in d.current_url:
        raise Stop("모델용 덴트버드가 로그인 화면입니다 — 그 창에서 다시 로그인해 주세요")

    say("스캔 올리는 중")
    _wait("새 케이스 화면이 안 떴습니다", 60, lambda: bool(d.find_elements("css selector", "input[type=file]")))
    d.find_element("css selector", "input[type=file]").send_keys(f"{upper}\n{lower}")
    _wait("스캔이 올라가지 않았습니다", UPLOAD_SECONDS,
          lambda: _enabled(d, "ImportDialogueDesignButton") and "상악" in _text(d) and "하악" in _text(d), d)
    seen = _text(d)
    if upper.name not in seen or lower.name not in seen:
        raise Stop("올린 스캔 둘이 창에 다 보이지 않습니다")
    title = d.find_elements("css selector", "[data-testid='ImportDialogueTitleInput']")
    if not title:
        raise Stop("케이스 이름 칸을 못 찾았습니다")
    _set_input(d, title[0], case)
    time.sleep(1)
    if title[0].get_attribute("value") != case:
        raise Stop("케이스 이름이 안 들어갔습니다 — 환자 이름이 새겨질 수 있어 멈춥니다")
    _click(d, "ImportDialogueDesignButton")

    # ★ 작업 화면은 새 탭으로 열립니다 (2026-12-10 손으로 볼 때 목록 탭을 잘못 잡았음)
    def work_tab():
        new = [t for t in _tabs() if "/modeler/modeler-case" in t.get("url", "") and t["id"] not in before]
        if new and new[0]["id"] in d.window_handles:
            d.switch_to.window(new[0]["id"])
            mine.append(new[0]["id"])
            return True
        return "/modeler/modeler-case" in d.current_url
    _wait("작업 화면이 안 열렸습니다", 120, work_tab)
    _wait("작업 화면이 준비되지 않았습니다", 120, lambda: _enabled(d, "GenerateButton"))

    say("설정 넣는 중")
    _click_text(d, "빠른 설정", "button")
    _wait("빠른 설정 목록이 안 떴습니다", 20, lambda: PRESET in _text(d))
    _click_text(d, PRESET, "li")
    _wait("빠른 설정 확인 창이 안 떴습니다", 20, lambda: _has(d, "ConfirmButton"))
    _click(d, "ConfirmButton")
    time.sleep(3)

    _click(d, "ToolButtonDIE")
    _wait("다이 화면이 안 떴습니다", 60, lambda: _has(d, "DiePanelApplyButton"))
    # ★ 지대치는 덴트버드가 스스로 찾아 넣습니다. 하나도 없으면 사람이 찍어야 하니 멈춥니다
    #   찾는 데 걸리는 시간을 모릅니다 — 3초만 보고 없다고 하지 않게 20초까지 봅니다
    dies = []
    for _ in range(10):
        dies = d.find_elements("css selector", "[data-testid^='DieTeethListButton-']")
        if dies:
            break
        time.sleep(2)
    if not dies:
        raise Stop(
            "지대치를 스스로 찾지 못했습니다 — 모델용 크롬 창에 화면을 그대로 두었습니다. "
            "거기서 「치아 추가」로 지대치를 찍고 이어서 만들어 주세요"
        )
    teeth = [e.get_attribute("data-testid").rsplit("-", 1)[-1] for e in dies]
    _click(d, "DieTypeButton-CutoutDie")
    time.sleep(2)
    gap = _die_gap(d)
    _set_input(d, gap, DIE_GAP_MM)
    time.sleep(1)
    if abs(float(_die_gap(d).get_attribute("value")) - float(DIE_GAP_MM)) > 1e-6:
        raise Stop("다이 갭 값이 안 들어갔습니다")
    _click(d, "DiePanelApplyButton")
    _wait("다이 적용 뒤 「생성」이 안 켜졌습니다", 120, lambda: _enabled(d, "GenerateButton"))

    say(f"모델 만드는 중 (다이 {', '.join(teeth)})")
    t0 = time.time()
    _click(d, "GenerateButton")
    time.sleep(5)
    _wait("모델 생성이 끝나지 않았습니다", GENERATE_SECONDS,
          lambda: "상악 모델" in _text(d) and _enabled(d, "export-button"), d)
    say(f"생성 {int(time.time() - t0)}초")

    say("내려받는 중")
    _click(d, "export-button")
    _press_export(d)

    def arrived() -> dict[str, Path]:
        got: dict[str, Path] = {}
        for p in downloads.glob(f"{case}_*.stl"):
            k = export_kind(p.name, case)
            if k and p.stat().st_mtime >= started and (k not in got or p.stat().st_mtime > got[k].stat().st_mtime):
                got[k] = p
        return got

    def settled() -> bool:
        if list(downloads.glob(f"{case}_*.crdownload")):
            return False
        got = arrived()
        return complete(set(got)) and len([k for k in got if k.startswith("die-")]) >= len(teeth)
    _wait("내려받은 파일이 다 오지 않았습니다", DOWNLOAD_SECONDS, settled)
    time.sleep(2)

    out.mkdir(parents=True, exist_ok=True)
    placed = []
    for kind, src in sorted(arrived().items()):
        dst = out / f"{case}_model_{kind}.stl"
        shutil.move(str(src), str(dst))
        placed.append(dst)
    try:
        _click_text(d, "닫기", "button")
    except Stop:
        pass
    say(f"끝 — {len(placed)}개")
    return placed


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print(__doc__)
        return 2
    try:
        for p in make(argv[0], Path(argv[1]), Path(argv[2]), Path(argv[3])):
            print(p)
    except Stop as e:
        print(f"멈춤: {e}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
