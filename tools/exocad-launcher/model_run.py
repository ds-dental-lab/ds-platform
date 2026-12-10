# -*- coding: utf-8 -*-
r"""모델 만들기 — 런처의 방 (2026-12-10).

센터 주문 화면에서 「모델」을 누르면 브라우저가 `denflow://model/<주문ID>?t=<토큰>` 을 열고,
런처가 이리로 옵니다.

    주문 정보 받기 → 스캔 받기·풀기 → 위턱·아래턱 고르기 → 모델 만들기(model_make) → STL 놓기

★ [디자인PC] 에서만 씁니다. 모델용 덴트버드 창(model_web.py — 임시치아와 다른 계정·다른 크롬)이
  떠 있고 로그인돼 있어야 합니다. 아니면 까닭을 말하고 멈춥니다.
★ 케이스 이름은 **주문번호** 입니다 — 모델 옆면과 파일 이름에 찍힙니다. 환자 이름은 안 넣습니다.
★ STL 은 그 주문의 exocad 케이스 폴더가 있으면 그 안의 `모델` 폴더에, 없으면 문서의
  `DenFlow 모델\<주문번호>` 에 놓고, 끝나면 그 폴더를 엽니다.
★ **창을 안 띄웁니다** (사용자 2026-12-10 "exocad 변환기처럼 안 보이게"). exocad 보내기와 같은 모양 —
  시작과 끝에 화면 구석의 알림 띠가 3초씩, 실패했을 때만 사람이 닫는 알림창.
★ 다 되면 서버에 "만들었다" 한 줄을 남깁니다 — 주문 화면의 「모델」 단추에 ✓ 가 붙습니다.
  못 남겨도 모델은 이미 놓여 있으니 멈추지 않습니다.
"""
from __future__ import annotations

import json
import os
import shutil
import threading
import tkinter as tk
import urllib.error
import urllib.request
from pathlib import Path

from design_scans import PickError, candidates, is_upper, pick, unzip_all

STATE = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow"
WORK = STATE / "모델일감"


class Halt(Exception):
    """사람이 읽을 멈춤"""


# ---------- 순수 함수 (테스트로 잠급니다) ----------

def jaws(files: list[Path], teeth: list[int]) -> tuple[Path, Path]:
    """(위턱, 아래턱). 이름 규칙은 임시치아 설계와 같은 것(design_scans.pick)을 씁니다

    ★ 같은 이름의 ply 가 옆에 있으면 ply 를 올립니다 — 손으로 통과한 것이 ply 입니다(색도 있음).
    """
    if not teeth:
        raise Halt("작업 치아가 없습니다")
    try:
        prep, anta = pick(files, teeth[0])
    except PickError as e:
        raise Halt(str(e)) from e
    upper, lower = (prep, anta) if is_upper(teeth[0]) else (anta, prep)

    def prefer_ply(p: Path) -> Path:
        twin = p.with_suffix(".ply")
        return twin if p.suffix.lower() != ".ply" and twin.is_file() else p
    return prefer_ply(upper), prefer_ply(lower)


def refuse(teeth: list[dict]) -> str | None:
    """이 주문으로는 모델을 안 만드는 까닭. 만들어도 되면 None

    ★ 임플란트는 뺍니다 (사용자 2026-12-10 "marker 는 스캔바디라서 쓸모가 없어 보인다 · 이번 건 제외하자").
      스캔에 지대치가 아니라 스캔바디가 서 있어 다이를 못 잡습니다. 커스텀 어버트먼트 디자인 파일을
      올려 분리형으로 되는지는 나중에 따로 확인하기로 했습니다.
    """
    if any((t.get("type") or "") == "implant" for t in teeth):
        return "임플란트 주문은 아직 모델을 만들지 않습니다 — 스캔에 지대치 대신 스캔바디가 있습니다"
    return None


def case_folder(cad: Path | None, case_name: str) -> Path | None:
    """그 환자의 exocad 케이스 폴더 중 가장 새것 ('날짜_이름', 비켜 간 '_2' 포함). 없으면 None"""
    if not cad or not cad.is_dir() or not case_name:
        return None
    hits = [
        p for p in cad.iterdir()
        if p.is_dir() and len(p.name) > 11 and p.name[10] == "_"
        and (p.name[11:] == case_name or (p.name[11:].startswith(case_name + "_") and p.name[11 + len(case_name) + 1:].isdigit()))
    ]
    return max(hits, key=lambda p: p.stat().st_mtime) if hits else None


def out_folder(cad: Path | None, case_name: str, order_no: str, documents: Path) -> Path:
    found = case_folder(cad, case_name)
    return (found / "모델") if found else (documents / "DenFlow 모델" / order_no)


# ---------- 일 ----------

def _download(files: list[dict], folder: Path) -> None:
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    for f in files:
        name = Path(f["name"]).name or "scan"
        try:
            with urllib.request.urlopen(f["url"], timeout=600) as r:
                (folder / name).write_bytes(r.read())
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            raise Halt(f"스캔을 받다 끊겼습니다 — {e}") from e


def report_made(base_url: str, order_id: str, token: str) -> bool:
    """서버에 '만들었다' 를 남깁니다. 못 남기면 False — 부른 쪽은 멈추지 않습니다"""
    req = urllib.request.Request(
        f"{base_url}/api/exocad/orders/{order_id}/model?t={token}", data=b"{}",
        headers={"Content-Type": "application/json"}, method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status == 200
    except (urllib.error.URLError, TimeoutError, ValueError):
        return False


def work(order_id: str, token: str, say, named=lambda order_no: None) -> Path:
    """끝까지 하고 STL 을 놓은 폴더를 돌려줍니다"""
    from launcher import load_config, safe_case_name  # noqa: PLC0415
    import model_make  # noqa: PLC0415

    cfg = load_config()
    say("주문 정보를 받는 중")
    url = f"{cfg['base_url']}/api/exocad/orders/{order_id}?t={token}"
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            data = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise Halt(f"덴플로우가 거절했습니다 ({e.code}) — 주문 화면을 새로 고치고 다시 눌러 주세요") from e
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        raise Halt(f"덴플로우에 닿지 못했습니다 — {e}") from e
    order_no = data.get("orderNo") or ""
    teeth = [int(t["number"]) for t in data.get("teeth", [])]
    if not order_no:
        raise Halt("주문번호가 없습니다")
    named(order_no)
    if not data.get("files"):
        raise Halt("이 주문에는 스캔 파일이 없습니다")
    why = refuse(data.get("teeth", []))
    if why:
        raise Halt(why)

    say("스캔을 받는 중")
    folder = WORK / model_make.safe_name(order_no)
    _download(data["files"], folder)
    try:
        unzip_all(folder)
        files = candidates(folder)
    except PickError as e:
        raise Halt(str(e)) from e
    upper, lower = jaws(files, teeth)

    cad = Path(cfg["exocad_dir"]) / "CAD-Data" if cfg.get("exocad_dir") else None
    out = out_folder(cad, safe_case_name(data.get("patientName") or ""), model_make.safe_name(order_no), Path.home() / "Documents")
    try:
        placed = model_make.make(order_no, upper, lower, out, say=say)
    except model_make.Stop as e:
        raise Halt(str(e)) from e
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    say(f"모델 {len(placed)}개를 놓았습니다 — {out}")
    if not report_made(cfg["base_url"], order_id, token):
        say("★ 주문 화면의 ✓ 표시는 못 남겼습니다 (서버에 닿지 못함) — 모델은 놓여 있습니다")
    return out


def run_model(order_id: str, token: str) -> int:
    from launcher import LOG_DIR, Window  # noqa: PLC0415

    win = Window()
    code = {"v": 1}
    win.root.after(0, lambda: win._show_toast("덴플로우 — 모델 만드는 중", "1분쯤 걸립니다"))

    def named(order_no: str) -> None:
        win._case = order_no
        win.root.after(0, lambda: win._show_toast("덴플로우 — 모델 만드는 중", order_no))

    def job() -> None:
        try:
            out = work(order_id, token, win.log, named)
        except Halt as e:
            win.log(str(e))
            win.root.after(0, lambda: _fail(win, "모델을 만들지 못했습니다", LOG_DIR))
            return
        except Exception as e:  # noqa: BLE001
            win.log(repr(e)[:400])
            win.root.after(0, lambda: _fail(win, "예상 못 한 오류로 멈췄습니다", LOG_DIR))
            return
        code["v"] = 0
        win.folder = out
        win.root.after(0, lambda: win._show_toast("✓ 모델 완료", f"{win._case} · {out.parent.name} / {out.name}", fg="#7EE2A8", ms=5000))
        win.root.after(5600, win.root.quit)

    threading.Thread(target=job, daemon=True).start()
    win.root.mainloop()
    return code["v"]


def _fail(win, title: str, log_dir: Path) -> None:
    """실패만 사람이 닫습니다. 까닭이 제목이고, 거쳐 온 단계가 아래에 있습니다"""
    win._fail_dialog(title, log_dir)
    for w in win.root.winfo_children():
        if isinstance(w, tk.Toplevel) and w.title().endswith("exocad 실패"):
            w.title("덴플로우 — 모델 만들기 실패")
