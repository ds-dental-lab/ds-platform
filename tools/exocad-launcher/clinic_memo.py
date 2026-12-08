# -*- coding: utf-8 -*-
r"""exocad 옆에 늘 떠 있는 **치과 메모 창** (2026-12-02).

    pythonw clinic_memo.py            런처가 주문을 exocad 로 보낼 때 저절로 띄웁니다
    python  clinic_memo.py --show     지금 적혀 있는 메모로 한 번 띄워 봅니다

★★ 왜 — 디자이너는 exocad 로 작업하면서 그 치과의 내면값과 메모를 보려고 **덴플로우 창을 따로 열어**
  확인했습니다 (사용자 2026-12-02 — "작업할 때 메모가 고정된 위치에 자동으로 뜬다면 편할 것 같다").
  주문을 exocad 로 보내는 순간, 그 치과의 메모가 화면 한쪽에 뜹니다.

★ exocad 안에 칸을 심는 것이 아닙니다(그 길은 없습니다). **늘 맨 위에 떠 있는 작은 창**입니다.
★ 런처는 주문을 보내고 곧 꺼지는 프로그램이라, 이 창은 **따로 사는 프로그램**입니다.
    - 런처가 메모를 파일(clinic_memo.json)에 적고 이 창을 띄웁니다.
    - 이미 떠 있으면 새로 안 띄웁니다 — 떠 있는 창이 파일이 바뀐 것을 보고 내용을 바꿉니다.
    - exocad(목록·CAD)를 다 닫으면 이 창도 닫힙니다.
    - ✕ 는 **끄는 것이 아니라 숨기는 것**입니다 (사용자 2026-12-08 — "끄게 되면 q 눌러도 다시 안 생기네").
      숨긴 뒤 Q 를 누르면 다시 나옵니다. 다음 주문을 보내도 다시 나옵니다.
★ 끌어서 옮긴 자리를 기억합니다. 접으면 치과 이름 한 줄만 남습니다.
★ **Q 를 누르면 접고 폅니다** (사용자 2026-12-02). exocad 가 앞에 있을 때만 듣습니다.
★ **맨 위에 이 주문의 제품**을 적습니다 (사용자 2026-12-08 — "현재 주문이 SCRP 인지 세멘인지도 보이면").
  임플란트는 조이는 방식과 붙이는 방식이 설계부터 다른데 exocad 주문서에는 그 구분이 없습니다.
  그래서 적어 둔 메모가 없는 치과의 주문에도 창은 뜹니다(제품 한 줄).
★ 모양 (사용자 2026-12-08 — "너무 투박해 보이네") — 어두운 판, 둥근 모서리, 수치는 칸으로.
  exocad 화면 위에 얹히는 것이라 흰 창보다 눈에 덜 걸립니다.
★ 덴플로우에서 버튼으로 보낸 주문의 메모만 압니다.
★★ **exocad 를 여러 개 켜면 앞에 온 케이스의 메모로 바뀝니다** (사용자 2026-12-08 — "탭이 바뀔 때마다 적용은 안 되네").
    - exocad CAD 창의 제목이 '<환자>, <폴더 이름> - exocad DentalCAD …' 입니다. 폴더 이름은 런처가 지은 것이라
      런처가 케이스마다 메모를 **폴더 이름으로** 적어 두고(cases/), 창은 앞에 온 창의 제목을 보고 골라 띄웁니다.
    - **메모를 모르는 케이스가 앞에 오면 창을 감춥니다.** 다른 환자의 메모를 띄워 두는 것이 가장 나쁩니다.
      (덴플로우로 안 보낸 케이스, 이 기능 전에 보낸 케이스가 그렇습니다 — 다시 보내면 생깁니다)
    - 창 머리에 **환자와 주문번호**를 늘 적어 둡니다 — 지금 보는 케이스와 맞는지 눈으로도 가릴 수 있게.
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent

#: 한 PC 에 창 하나 — 이 자리를 먼저 잡은 쪽만 뜹니다
LOCK_PORT = 47631
#: 메모 파일이 바뀌었는지 보는 간격(ms)
WATCH_MS = 1500
#: exocad 가 아직 켜져 있는지 보는 간격(ms)
EXOCAD_MS = 20_000
#: exocad 프로그램 이름 — 목록(DentalDB)과 CAD 둘 중 하나라도 켜져 있으면 작업 중입니다
EXOCAD_EXES = ("DentalCADApp.exe", "DentalDB.exe")

#: 앞에 온 exocad 케이스를 살피는 간격(ms)
CASE_MS = 600
#: 케이스별 메모를 두는 날수 — 지난 것은 창이 뜰 때 지웁니다 (환자 이름이 든 파일입니다)
CASE_KEEP_DAYS = 14
#: CAD 창 제목에서 케이스를 가르는 글 — '<환자>, <폴더> - exocad DentalCAD 3.2 …'
CAD_TITLE_MARK = " - exocad DentalCAD"
CAD_EXE = "DentalCADApp.exe"

#: 접고 펴는 글쇠 — Q (사용자 2026-12-02 "q 로 하자")
FOLD_KEY = 0x51
FOLD_KEY_NAME = "Q"
#: 글쇠를 살피는 간격(ms)
KEY_MS = 40
#: 같이 눌려 있으면 듣지 않는 글쇠 — Ctrl · Alt · 윈도우 (Ctrl+Q 같은 다른 단축키와 안 섞이게)
MODIFIER_KEYS = (0x11, 0x12, 0x5B, 0x5C)

#: ★ 작게 (사용자 2026-12-08 — "너무 크면 불편해"). exocad 화면을 가리는 넓이가 곧 값입니다
WIDTH = 252
PAD = 10
CARD = "#171E28"     # 판
HEAD = "#1E2733"     # 머리
CELL = "#212B38"     # 수치 칸 · 치아 번호 알약
EDGE = "#313D4C"     # 테두리 · 가름선
INK = "#F1F4F7"
SOFT = "#8C9AAA"
BODY = "#D5DCE4"     # 긴 글
WARN_BG = "#372B12"
WARN_INK = "#FFCB7A"
SCRP_INK = "#74BBFF"  # 조이는 방식
CEM_INK = "#FFB86B"   # 붙이는 방식
FONT = "Malgun Gothic"
NUM_FONT = "Segoe UI"


def state_dir() -> Path:
    """메모·자리를 적어 두는 곳 — 런처의 상태 폴더. 시험에서는 DENFLOW_MEMO_DIR 로 바꿉니다"""
    override = os.environ.get("DENFLOW_MEMO_DIR")
    if override:
        return Path(override)
    from state import folder  # noqa: PLC0415

    return folder()


def memo_path() -> Path:
    return state_dir() / "clinic_memo.json"


def cases_dir() -> Path:
    return state_dir() / "clinic_memo_cases"


def case_path(folder: str) -> Path:
    """케이스 폴더 이름 → 그 케이스의 메모 파일. 폴더 이름은 런처가 이미 파일에 쓸 수 있게 고친 것입니다"""
    safe = "".join("_" if c in '\\/:*?"<>|' else c for c in folder).strip() or "_"
    return cases_dir() / f"{safe}.json"


def case_of_title(title: str) -> str | None:
    """
    exocad CAD 창의 제목 → 케이스 폴더 이름. CAD 창이 아니면 None.

        '홍길동, 2026-12-08_홍길동 - exocad DentalCAD 3.2 Elefsina …'  →  '2026-12-08_홍길동'

    ★ 환자 이름에 쉼표가 있어도 되게 **마지막 ', '** 뒤를 폴더로 봅니다 (폴더 이름에는 ', ' 가 안 생깁니다 —
      런처가 '날짜_이름' 으로 짓습니다).
    ★ 대화상자·저장 창처럼 제목이 다른 창은 None — 그때는 보던 메모를 그대로 둡니다.
    """
    at = title.find(CAD_TITLE_MARK)
    if at <= 0:
        return None
    head = title[:at]
    folder = head.rsplit(", ", 1)[-1].strip()
    return folder or None


def place_path() -> Path:
    return state_dir() / "clinic_memo_place.json"


# ---------------------------------------------------------------- 무엇을 적을까 (화면 없이 시험합니다)

def memo_of(data: dict) -> dict | None:
    """
    런처가 받은 주문 정보에서 창에 적을 것만 추립니다. 보여 줄 것이 없으면 None.

    ★ 서버가 못 읽었다고 한 건(memoError)은 **그 말을 적어서** 띄웁니다. 아무것도 안 뜨면
      디자이너는 "이 치과는 적어 둔 것이 없구나" 로 읽습니다.
    """
    memo = data.get("memo")
    head = {
        "patient": str(data.get("patientName") or ""),
        "orderNo": str(data.get("orderNo") or ""),
        "teeth": ", ".join(str(t.get("number")) for t in (data.get("teeth") or []) if t.get("number")),
    }
    # ★ 제품과 치과 이름은 메모 밖에 따로 옵니다 — 적어 둔 메모가 없는 치과의 주문에도 제품은 보여야 합니다.
    #   옛 서버는 안 보냅니다(빈 목록) — 그때는 전처럼 메모가 있을 때만 뜹니다.
    products = [
        {"teeth": str(p.get("teeth") or ""), "name": str(p.get("name") or "")}
        for p in (data.get("products") or [])
        if isinstance(p, dict) and p.get("name")
    ]
    head["products"] = products
    clinic = str(data.get("clinicName") or "")
    if data.get("memoError"):
        return {**head, "clinicName": clinic, "error": "치과 메모를 읽지 못했습니다 — 덴플로우 주문 화면에서 확인해 주세요"}
    if not isinstance(memo, dict):
        return {**head, "clinicName": clinic} if products else None
    return {**head, "clinicName": clinic, **memo}


def sections(memo: dict) -> list[tuple[str, str, str]]:
    """
    창에 그릴 줄들 — (종류, 이름표, 글).

    종류: 'product'(치아 번호, 제품) · 'alert'(주황 띠) · 'order'(이 주문의 메모) · 'pair'(이름: 값) · 'note'(긴 글)
    ★ 순서 — 이 주문에만 해당하는 것(제품, 치과가 적은 주문 메모)이 맨 위, 그다음 수치, 맨 아래 치과 메모.
      늘 같은 것은 아래에, 이번에만 다른 것은 위에 둡니다.
    ★ 메모를 못 읽었어도 제품은 적습니다 — 제품은 주문에서 온 것이라 따로 읽힙니다.
    """
    out: list[tuple[str, str, str]] = [
        ("product", str(p.get("teeth", "")), str(p.get("name", ""))) for p in memo.get("products") or []
    ]
    if memo.get("error"):
        return [*out, ("alert", "", str(memo["error"]))]
    if memo.get("changedOn"):
        m, d = str(memo["changedOn"])[5:7].lstrip("0"), str(memo["changedOn"])[8:10].lstrip("0")
        out.append(("alert", "", f"{m}월 {d}일에 내면값이 바뀌었습니다"))
    if memo.get("orderNote"):
        out.append(("order", "이 주문의 메모", str(memo["orderNote"])))
    for n in memo.get("numbers") or []:
        out.append(("pair", str(n.get("label", "")), str(n.get("value", ""))))
    if memo.get("hook"):
        out.append(("pair", "훅", "있음"))
    if memo.get("implantNote"):
        out.append(("note", "임플란트", str(memo["implantNote"])))
    if memo.get("note"):
        out.append(("note", "치과 메모", str(memo["note"])))
    return out


def product_tone(name: str) -> str:
    """
    제품 이름의 색 — 'scrp'(조이는 방식) · 'cem'(붙이는 방식) · ''(그 밖).

    ★ 둘은 홀 유무가 갈리는 것이라 글자를 읽기 전에 색으로 먼저 갈립니다.
    ★ 이름에 적힌 낱말로만 가립니다. 못 가리면 색을 안 입힙니다 — 틀린 색보다 색 없는 쪽이 낫습니다.
    """
    n = name.upper()
    if "SCRP" in n or "SCREW" in n:
        return "scrp"
    if "CEMENT" in n:
        return "cem"
    return ""


def head_line(memo: dict) -> str:
    """창 머리 둘째 줄 — '홍길동 · 35, 36 · ORD-…'. 지금 보는 케이스와 맞는지 가리는 줄입니다"""
    return " · ".join(x for x in (memo.get("patient"), memo.get("teeth"), memo.get("orderNo")) if x)


def clamp_place(x: int, y: int, w: int, h: int, sw: int, sh: int) -> tuple[int, int]:
    """기억한 자리가 화면 밖이면 안으로 — 모니터를 뺀 뒤에도 창을 잡을 수 있게"""
    return max(0, min(x, max(0, sw - w))), max(0, min(y, max(0, sh - 40)))


# ---------------------------------------------------------------- 접고 펴는 글쇠

def fold_pressed(was_down: bool, is_down: bool, modifier_down: bool, front_exe: str) -> bool:
    """
    지금 접고 펴야 하는가.

    ★ **눌린 순간에만** 한 번 — 누르고 있는 동안 계속 접혔다 펴졌다 하지 않게.
    ★ **exocad 가 앞에 있을 때만** 듣습니다. 브라우저나 메모장에서 q 를 칠 때마다 창이 접히면 안 됩니다.
    ★ Ctrl·Alt·윈도우 글쇠와 같이 눌렸으면 다른 단축키라 듣지 않습니다.
    """
    if not is_down or was_down or modifier_down:
        return False
    return front_exe.lower() in {e.lower() for e in EXOCAD_EXES}


def _key_down(vk: int) -> bool:
    import ctypes  # noqa: PLC0415

    return bool(ctypes.windll.user32.GetAsyncKeyState(vk) & 0x8000)


def _front_title() -> str:
    """지금 맨 앞에 있는 창의 제목 — 못 알아내면 빈 글"""
    import ctypes  # noqa: PLC0415

    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return ""
    buf = ctypes.create_unicode_buffer(600)
    user32.GetWindowTextW(hwnd, buf, len(buf))
    return buf.value


def _front_exe() -> str:
    """지금 맨 앞에 있는 창의 프로그램 이름 — 못 알아내면 빈 글"""
    import ctypes  # noqa: PLC0415
    from ctypes import wintypes  # noqa: PLC0415

    user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return ""
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    handle = kernel32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(520)
        size = wintypes.DWORD(len(buf))
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return ""
        return Path(buf.value).name
    finally:
        kernel32.CloseHandle(handle)


# ---------------------------------------------------------------- 런처가 부르는 것

def write_memo(data: dict) -> bool:
    """메모를 파일에 적습니다. 보여 줄 것이 없으면 파일을 지우고 False (떠 있는 창은 스스로 닫힙니다)"""
    memo = memo_of(data)
    path = memo_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if memo is None:
            path.unlink(missing_ok=True)
            return False
        path.write_text(json.dumps({**memo, "at": time.time()}, ensure_ascii=False), encoding="utf-8")
        return True
    except OSError:
        return False


def remember_case(data: dict, folder: str) -> bool:
    """
    런처가 케이스 폴더 이름을 정한 뒤 부릅니다 — 그 케이스의 메모를 폴더 이름으로 적어 둡니다.

    ★ 보여 줄 것이 없는 케이스는 **'없음' 이라고 적습니다**(파일을 안 두는 것이 아니라). 창이 '모르는 케이스' 와
      '아는데 적어 둔 것이 없는 케이스' 를 가르지 않아도 되게 — 둘 다 감춥니다. 다만 옛 메모가 남아 있으면 지웁니다.
    """
    memo = memo_of(data)
    path = case_path(folder)
    try:
        if memo is None:
            path.unlink(missing_ok=True)
            return False
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({**memo, "folder": folder, "at": time.time()}, ensure_ascii=False), encoding="utf-8")
        return True
    except OSError:
        return False


def forget_old_cases(now: float | None = None) -> int:
    """오래된 케이스 메모를 지웁니다 — 환자 이름이 든 파일이라 쌓아 두지 않습니다. 돌려주는 것: 지운 수"""
    limit = (time.time() if now is None else now) - CASE_KEEP_DAYS * 86400
    gone = 0
    try:
        for f in cases_dir().glob("*.json"):
            if f.stat().st_mtime < limit:
                f.unlink(missing_ok=True)
                gone += 1
    except OSError:
        pass
    return gone


def show_for(data: dict) -> bool:
    """런처가 주문 정보를 받은 뒤 부릅니다 — 메모를 적고, 창이 없으면 띄웁니다. 돌려주는 것: 띄울 것이 있었는가"""
    if not write_memo(data):
        return False
    exe = Path(sys.executable)
    pythonw = exe.with_name("pythonw.exe")
    from spawn import detached  # noqa: PLC0415

    detached([str(pythonw if pythonw.exists() else exe), str(HERE / "clinic_memo.py")])
    return True


# ---------------------------------------------------------------- 창

def _exocad_running() -> bool:
    for exe in EXOCAD_EXES:
        try:
            out = subprocess.run(
                ["tasklist", "/FI", f"IMAGENAME eq {exe}", "/NH"],
                capture_output=True, text=True, timeout=8,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            ).stdout
        except (OSError, subprocess.SubprocessError):
            return True  # 못 물어봤으면 켜져 있는 것으로 — 작업 중에 창이 사라지면 안 됩니다
        if exe.lower() in out.lower():
            return True
    return False


class MemoWindow:
    def __init__(self, auto_close: bool = True) -> None:
        import tkinter as tk  # noqa: PLC0415

        self.tk = tk
        self.root = tk.Tk()
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        self.root.configure(bg=EDGE)
        self.folded = False
        self.hidden = False     # 사람이 ✕ 로 숨김
        self.unknown = False    # 앞에 온 케이스의 메모를 몰라서 감춤
        self.case = ""          # 지금 띄운 메모의 케이스 폴더 이름
        self.mtime = 0.0
        self.seen_exocad = False
        self.auto_close = auto_close
        self._drag: tuple[int, int] | None = None
        self._key_was_down = False
        self.body = None
        self._build()
        self._load()
        self._place()
        self.root.after(WATCH_MS, self._watch)
        self.root.after(KEY_MS, self._watch_key)
        self.root.after(CASE_MS, self._watch_case)
        forget_old_cases()
        if auto_close:
            self.root.after(EXOCAD_MS, self._check_exocad)

    # -- 그리기
    def _build(self) -> None:
        tk = self.tk
        self.root.configure(bg=EDGE)
        try:
            self.root.attributes("-alpha", 0.97)
        except Exception:  # noqa: BLE001 — 비침은 멋일 뿐입니다
            pass
        self.frame = tk.Frame(self.root, bg=CARD)
        self.frame.pack(padx=1, pady=1, fill="both", expand=True)

        self.head = tk.Frame(self.frame, bg=HEAD, cursor="fleur")
        self.head.pack(fill="x")
        self.title = tk.Label(self.head, text="", font=(FONT, 10, "bold"), bg=HEAD, fg=INK, anchor="w")
        self.title.grid(row=0, column=0, sticky="we", padx=(PAD, 4), pady=(6, 0))
        self.sub = tk.Label(self.head, text="", font=(FONT, 8), bg=HEAD, fg=SOFT, anchor="w",
                            wraplength=WIDTH - PAD * 2, justify="left")
        self.sub.grid(row=1, column=0, columnspan=3, sticky="we", padx=PAD, pady=(0, 6))
        # 접고 펴는 단추 — 글쇠 모양. 글자는 그대로 두고 접힌 동안만 밝아집니다
        self.fold_btn = tk.Label(self.head, text=FOLD_KEY_NAME, font=(NUM_FONT, 8, "bold"), bg=CELL, fg=SOFT,
                                 cursor="hand2", padx=6, pady=0)
        self.fold_btn.grid(row=0, column=1, padx=2, pady=(6, 0))
        close = tk.Label(self.head, text="✕", font=(FONT, 9), bg=HEAD, fg=SOFT, cursor="hand2", padx=6)
        close.grid(row=0, column=2, padx=(2, PAD - 6), pady=(6, 0))
        self.head.columnconfigure(0, weight=1)

        self.fold_btn.bind("<Button-1>", lambda _e: self._toggle())
        close.bind("<Button-1>", lambda _e: self._hide())
        close.bind("<Enter>", lambda _e: close.config(fg=INK))
        close.bind("<Leave>", lambda _e: close.config(fg=SOFT))
        for w in (self.head, self.title, self.sub):
            w.bind("<ButtonPress-1>", self._drag_start)
            w.bind("<B1-Motion>", self._drag_move)
            w.bind("<ButtonRelease-1>", self._drag_end)

    def _round(self) -> None:
        """
        모서리를 둥글게 (윈도우 11). 옛 윈도우에서는 아무 일도 안 일어납니다 — 네모로 뜰 뿐입니다.
        """
        try:
            import ctypes  # noqa: PLC0415

            hwnd = ctypes.windll.user32.GetParent(self.root.winfo_id()) or self.root.winfo_id()
            pref = ctypes.c_int(2)  # DWMWCP_ROUND
            ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(pref), ctypes.sizeof(pref))
        except Exception:  # noqa: BLE001
            pass

    def _gap(self, parent, h: int) -> None:  # noqa: ANN001
        self.tk.Frame(parent, bg=CARD, height=h).pack(fill="x")

    def _rule(self, parent) -> None:  # noqa: ANN001
        self.tk.Frame(parent, bg=EDGE, height=1).pack(fill="x", padx=PAD, pady=(7, 0))

    def _render(self, memo: dict) -> None:
        tk = self.tk
        inner = WIDTH - PAD * 2
        self.title.config(text=memo.get("clinicName") or "덴플로우 메모")
        self.sub.config(text=head_line(memo))
        if self.body is not None:
            self.body.destroy()
        self.body = body = tk.Frame(self.frame, bg=CARD)
        rows = sections(memo)

        # 1. 이 주문의 제품 — 치아 번호 알약 + 이름. SCRP·Cementation 은 색으로 먼저 갈립니다
        products = [r for r in rows if r[0] == "product"]
        for _kind, teeth, name in products:
            line = tk.Frame(body, bg=CARD)
            line.pack(fill="x", padx=PAD, pady=(7, 0))
            if teeth:
                tk.Label(line, text=teeth, font=(NUM_FONT, 9, "bold"), bg=CELL, fg=INK, padx=6, pady=1).pack(side="left", anchor="n")
            tone = product_tone(name)
            tk.Label(line, text=name, font=(NUM_FONT, 10, "bold"), bg=CARD,
                     fg=SCRP_INK if tone == "scrp" else CEM_INK if tone == "cem" else INK,
                     anchor="w", justify="left", wraplength=inner - 60).pack(side="left", padx=(7, 0), fill="x")

        rest = [r for r in rows if r[0] != "product"]
        if products and rest:
            self._rule(body)

        # 2. 띠와 이 주문의 메모 — 이번에만 해당하는 것
        for kind, label, text in rest:
            if kind == "alert":
                tk.Label(body, text=text, font=(FONT, 8, "bold"), bg=WARN_BG, fg=WARN_INK, anchor="w",
                         wraplength=inner - 16, justify="left", padx=8, pady=4).pack(fill="x", padx=PAD, pady=(7, 0))
            elif kind == "order":
                box = tk.Frame(body, bg=WARN_INK)   # 왼쪽 주황 줄
                box.pack(fill="x", padx=PAD, pady=(7, 0))
                pane = tk.Frame(box, bg=WARN_BG)
                pane.pack(fill="x", padx=(3, 0))
                # ★ 이름표는 뺐습니다 — 주황 줄이 곧 '이 주문의 메모' 입니다 (작게, 2026-12-08)
                tk.Label(pane, text=text, font=(FONT, 9), bg=WARN_BG, fg=INK, anchor="w",
                         wraplength=inner - 20, justify="left").pack(fill="x", padx=8, pady=(4, 5))

        # 3. 수치 — 두 칸씩, 한 줄에 이름(왼쪽)과 값(오른쪽)
        pairs = [r for r in rest if r[0] == "pair"]
        if pairs:
            grid = tk.Frame(body, bg=CARD)
            grid.pack(fill="x", padx=PAD, pady=(7, 0))
            grid.columnconfigure(0, weight=1, uniform="fit")
            grid.columnconfigure(1, weight=1, uniform="fit")
            for i, (_kind, label, text) in enumerate(pairs):
                r, c = divmod(i, 2)
                cell = tk.Frame(grid, bg=CELL)
                cell.grid(row=r, column=c, sticky="we", padx=(0, 2) if c == 0 else (2, 0), pady=(0 if r == 0 else 4, 0))
                tk.Label(cell, text=label, font=(FONT, 8), bg=CELL, fg=SOFT, anchor="w").pack(side="left", padx=(7, 0), pady=3)
                tk.Label(cell, text=text, font=(NUM_FONT, 10, "bold"), bg=CELL, fg=INK, anchor="e").pack(side="right", padx=(0, 7), pady=3)

        # 4. 긴 글 — 늘 같은 것은 아래
        notes = [r for r in rest if r[0] == "note"]
        for i, (_kind, label, text) in enumerate(notes):
            if i == 0 and (pairs or any(r[0] in ("alert", "order") for r in rest)):
                self._rule(body)
            tk.Label(body, text=label, font=(FONT, 8, "bold"), bg=CARD, fg=SOFT, anchor="w").pack(fill="x", padx=PAD, pady=(6, 0))
            tk.Label(body, text=text, font=(FONT, 9), bg=CARD, fg=BODY, anchor="w",
                     wraplength=inner, justify="left").pack(fill="x", padx=PAD, pady=(0, 0))

        self._gap(body, 8)
        if not self.folded:
            body.pack(fill="x")
        self.root.update_idletasks()
        self.root.geometry(f"{WIDTH}x{self.root.winfo_reqheight()}")

    def _load(self) -> bool:
        path = memo_path()
        try:
            self.mtime = path.stat().st_mtime
            memo = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        self._render(memo)
        self.case = ""  # 방금 보낸 주문 — 폴더 이름은 곧 런처가 적습니다. 앞에 온 CAD 창이 생기면 그때 맞춥니다
        return True

    def _show_now(self) -> None:
        """보여야 하는지 다시 따져 창을 내놓거나 감춥니다 — 사람이 숨겼거나, 모르는 케이스면 감춥니다"""
        want = not self.hidden and not self.unknown
        showing = self.root.state() != "withdrawn"
        if want and not showing:
            self.root.deiconify()
            self.root.attributes("-topmost", True)
            self._round()
        elif not want and showing:
            self.root.withdraw()

    def _watch_case(self) -> None:
        """
        앞에 온 exocad CAD 창이 어느 케이스인지 보고 메모를 맞춥니다.

        ★ CAD 창이 아닌 것이 앞에 있으면(브라우저·목록·대화상자) 아무것도 안 바꿉니다.
        ★ 모르는 케이스면 감춥니다 — 다른 환자의 메모가 떠 있으면 안 됩니다.
        """
        try:
            if _front_exe().lower() == CAD_EXE.lower():
                case = case_of_title(_front_title())
                if case and case != self.case:
                    try:
                        memo = json.loads(case_path(case).read_text(encoding="utf-8"))
                    except (OSError, ValueError):
                        memo = None
                    self.case = case
                    self.unknown = memo is None
                    if memo is not None:
                        self._render(memo)
                    self._show_now()
        except Exception:  # noqa: BLE001 — 살피기가 창을 죽이면 안 됩니다
            pass
        self.root.after(CASE_MS, self._watch_case)

    # -- 자리
    def _place(self) -> None:
        self.root.update_idletasks()
        sw, sh = self.root.winfo_screenwidth(), self.root.winfo_screenheight()
        h = self.root.winfo_reqheight()
        x, y = sw - WIDTH - 16, 120  # 처음 자리 — 화면 오른쪽 위. exocad 의 가운데 화면을 가리지 않습니다
        try:
            saved = json.loads(place_path().read_text(encoding="utf-8"))
            x, y = int(saved["x"]), int(saved["y"])
            self.folded = bool(saved.get("folded", False))
        except (OSError, ValueError, KeyError, TypeError):
            pass
        x, y = clamp_place(x, y, WIDTH, h, sw, sh)
        self.root.geometry(f"+{x}+{y}")
        self._round()
        if self.folded:
            self.folded = False
            self._toggle(save=False)

    def _save_place(self) -> None:
        try:
            place_path().write_text(
                json.dumps({"x": self.root.winfo_x(), "y": self.root.winfo_y(), "folded": self.folded}), encoding="utf-8")
        except OSError:
            pass

    def _drag_start(self, e) -> None:  # noqa: ANN001
        self._drag = (e.x_root - self.root.winfo_x(), e.y_root - self.root.winfo_y())

    def _drag_move(self, e) -> None:  # noqa: ANN001
        if self._drag:
            self.root.geometry(f"+{e.x_root - self._drag[0]}+{e.y_root - self._drag[1]}")

    def _drag_end(self, _e) -> None:  # noqa: ANN001
        self._drag = None
        self._save_place()

    def _hide(self) -> None:
        """✕ — 숨기기만 합니다. 프로그램은 살아서 Q 와 다음 주문을 기다립니다"""
        self._save_place()
        self.hidden = True
        self.root.withdraw()

    def _unhide(self) -> None:
        """숨긴 창을 다시 — 펼친 채로 나옵니다 (보려고 부른 것이니까)"""
        self.hidden = False
        self._show_now()
        if self.folded:
            self._toggle()

    def _toggle(self, save: bool = True) -> None:
        self.folded = not self.folded
        if self.body is not None:
            if self.folded:
                self.body.pack_forget()
            else:
                self.body.pack(fill="x")
        self.fold_btn.config(bg=SCRP_INK if self.folded else CELL, fg=CARD if self.folded else SOFT)
        self.root.update_idletasks()
        self.root.geometry(f"{WIDTH}x{self.root.winfo_reqheight()}")
        if save:
            self._save_place()

    # -- 지켜보기
    def _watch_key(self) -> None:
        """
        Q 가 눌렸는지 살핍니다.

        ★★ 글쇠를 **가로채지 않고 보기만** 합니다. 가로채면(전역 단축키로 등록하면) exocad 에서 파일 이름에
          q 를 칠 수 없게 됩니다. 그래서 Q 는 exocad 에도 그대로 갑니다 — exocad 에서 글자를 치다 q 가
          들어가면 창이 한 번 접히거나 펴질 수 있습니다(한 번 더 누르면 돌아옵니다).
        """
        try:
            down = _key_down(FOLD_KEY)
            if down and not self._key_was_down:
                mods = any(_key_down(k) for k in MODIFIER_KEYS)
                if fold_pressed(self._key_was_down, down, mods, _front_exe()):
                    if self.hidden:
                        self._unhide()
                    else:
                        self._toggle()
            self._key_was_down = down
        except Exception:  # noqa: BLE001 — 글쇠 살피기가 창을 죽이면 안 됩니다
            pass
        self.root.after(KEY_MS, self._watch_key)

    def _watch(self) -> None:
        path = memo_path()
        try:
            m = path.stat().st_mtime
        except OSError:
            self._quit()  # 메모가 지워졌습니다 — 다음 주문에 보여 줄 것이 없습니다
            return
        if m != self.mtime:
            self._load()
            self.unknown = False
            if self.hidden:
                self._unhide()  # 새 주문입니다 — 숨겨 둔 창도 다시 나옵니다
            else:
                self._show_now()
            self.root.attributes("-topmost", True)
        self.root.after(WATCH_MS, self._watch)

    def _check_exocad(self) -> None:
        running = _exocad_running()
        if running:
            self.seen_exocad = True
        elif self.seen_exocad:
            self._quit()  # exocad 를 다 닫았습니다 — 작업이 끝났습니다
            return
        self.root.after(EXOCAD_MS, self._check_exocad)

    def _quit(self) -> None:
        self._save_place()
        self.root.destroy()

    def run(self) -> None:
        self.root.mainloop()


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if not memo_path().is_file():
        return 0
    # ★ 한 PC 에 창 하나. 이미 떠 있으면 그 창이 파일을 보고 스스로 바뀝니다
    lock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lock.bind(("127.0.0.1", LOCK_PORT))
        lock.listen(1)
    except OSError:
        return 0
    MemoWindow(auto_close="--show" not in args).run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
