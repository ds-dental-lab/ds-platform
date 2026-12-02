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
    - exocad(목록·CAD)를 다 닫으면 이 창도 닫힙니다. ✕ 로 먼저 닫아도 됩니다.
★ 끌어서 옮긴 자리를 기억합니다. 접으면 치과 이름 한 줄만 남습니다.
★ **Q 를 누르면 접고 폅니다** (사용자 2026-12-02). exocad 가 앞에 있을 때만 듣습니다.
★ 덴플로우에서 버튼으로 보낸 주문의 메모만 압니다. exocad 안에서 다른 케이스로 넘어가도 창은 따라가지
  않습니다 — 그래서 창 머리에 **환자와 주문번호**를 늘 적어 둡니다(지금 보는 케이스와 다르면 눈에 띄게).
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

#: 접고 펴는 글쇠 — Q (사용자 2026-12-02 "q 로 하자")
FOLD_KEY = 0x51
FOLD_KEY_NAME = "Q"
#: 글쇠를 살피는 간격(ms)
KEY_MS = 40
#: 같이 눌려 있으면 듣지 않는 글쇠 — Ctrl · Alt · 윈도우 (Ctrl+Q 같은 다른 단축키와 안 섞이게)
MODIFIER_KEYS = (0x11, 0x12, 0x5B, 0x5C)

WIDTH = 300
INK = "#14263A"
NAVY = "#16324F"
SOFT = "#5B6C7D"
LINE = "#E3E8EB"
WARN_BG = "#FFF6E5"
WARN_INK = "#8A5A12"
FONT = "Malgun Gothic"


def state_dir() -> Path:
    """메모·자리를 적어 두는 곳 — 런처의 상태 폴더. 시험에서는 DENFLOW_MEMO_DIR 로 바꿉니다"""
    override = os.environ.get("DENFLOW_MEMO_DIR")
    if override:
        return Path(override)
    from state import folder  # noqa: PLC0415

    return folder()


def memo_path() -> Path:
    return state_dir() / "clinic_memo.json"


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
    if data.get("memoError"):
        return {**head, "clinicName": "", "error": "치과 메모를 읽지 못했습니다 — 덴플로우 주문 화면에서 확인해 주세요"}
    if not isinstance(memo, dict):
        return None
    return {**head, **memo}


def sections(memo: dict) -> list[tuple[str, str, str]]:
    """
    창에 그릴 줄들 — (종류, 이름표, 글).

    종류: 'alert'(주황 띠) · 'order'(이 주문의 메모) · 'pair'(이름: 값) · 'note'(긴 글)
    ★ 순서 — 이 주문에만 해당하는 것(치과가 적은 주문 메모)이 맨 위, 그다음 수치, 맨 아래 치과 메모.
      늘 같은 것은 아래에, 이번에만 다른 것은 위에 둡니다.
    """
    if memo.get("error"):
        return [("alert", "", str(memo["error"]))]
    out: list[tuple[str, str, str]] = []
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
        self.root.configure(bg=LINE)
        self.folded = False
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
        if auto_close:
            self.root.after(EXOCAD_MS, self._check_exocad)

    # -- 그리기
    def _build(self) -> None:
        tk = self.tk
        self.frame = tk.Frame(self.root, bg="#FFFFFF")
        self.frame.pack(padx=1, pady=1, fill="both", expand=True)

        self.head = tk.Frame(self.frame, bg=NAVY, cursor="fleur")
        self.head.pack(fill="x")
        self.title = tk.Label(self.head, text="", font=(FONT, 11, "bold"), bg=NAVY, fg="#FFFFFF", anchor="w")
        self.title.grid(row=0, column=0, sticky="we", padx=(12, 4), pady=(8, 0))
        self.sub = tk.Label(self.head, text="", font=(FONT, 9), bg=NAVY, fg="#B9C6D4", anchor="w",
                            wraplength=WIDTH - 24, justify="left")
        self.sub.grid(row=1, column=0, columnspan=3, sticky="we", padx=12, pady=(0, 8))
        self.fold_btn = tk.Label(self.head, text=f"접기 {FOLD_KEY_NAME}", font=(FONT, 9), bg=NAVY, fg="#B9C6D4", cursor="hand2")
        self.fold_btn.grid(row=0, column=1, padx=4, pady=(8, 0))
        close = tk.Label(self.head, text="✕", font=(FONT, 10, "bold"), bg=NAVY, fg="#B9C6D4", cursor="hand2")
        close.grid(row=0, column=2, padx=(4, 10), pady=(8, 0))
        self.head.columnconfigure(0, weight=1)

        self.fold_btn.bind("<Button-1>", lambda _e: self._toggle())
        close.bind("<Button-1>", lambda _e: self._quit())
        for w in (self.head, self.title, self.sub):
            w.bind("<ButtonPress-1>", self._drag_start)
            w.bind("<B1-Motion>", self._drag_move)
            w.bind("<ButtonRelease-1>", self._drag_end)

    def _render(self, memo: dict) -> None:
        tk = self.tk
        self.title.config(text=memo.get("clinicName") or "덴플로우 메모")
        self.sub.config(text=head_line(memo))
        if self.body is not None:
            self.body.destroy()
        self.body = tk.Frame(self.frame, bg="#FFFFFF")
        rows = sections(memo)
        pairs = tk.Frame(self.body, bg="#FFFFFF")
        pair_count = 0
        for kind, label, text in rows:
            if kind == "alert":
                tk.Label(self.body, text=text, font=(FONT, 9, "bold"), bg=WARN_BG, fg=WARN_INK, anchor="w",
                         wraplength=WIDTH - 36, justify="left", padx=10, pady=6).pack(fill="x", padx=8, pady=(8, 0))
            elif kind == "pair":
                r, c = divmod(pair_count, 2)
                cell = tk.Frame(pairs, bg="#FFFFFF")
                cell.grid(row=r, column=c, sticky="we", padx=(0, 10), pady=2)
                tk.Label(cell, text=label, font=(FONT, 9), bg="#FFFFFF", fg=SOFT, anchor="w", width=7).pack(side="left")
                tk.Label(cell, text=text, font=(FONT, 11, "bold"), bg="#FFFFFF", fg=INK, anchor="w").pack(side="left")
                pair_count += 1
            else:
                if pair_count and not pairs.winfo_ismapped():
                    pairs.pack(fill="x", padx=12, pady=(8, 0))
                box_bg = WARN_BG if kind == "order" else "#FFFFFF"
                box = tk.Frame(self.body, bg=box_bg)
                box.pack(fill="x", padx=8 if kind == "order" else 12, pady=(8, 0))
                tk.Label(box, text=label, font=(FONT, 9, "bold"), bg=box_bg,
                         fg=WARN_INK if kind == "order" else SOFT, anchor="w").pack(fill="x", padx=4 if kind == "order" else 0, pady=(4 if kind == "order" else 0, 0))
                tk.Label(box, text=text, font=(FONT, 10), bg=box_bg, fg=INK, anchor="w",
                         wraplength=WIDTH - 36, justify="left").pack(fill="x", padx=4 if kind == "order" else 0, pady=(0, 4 if kind == "order" else 0))
        if pair_count and not pairs.winfo_ismapped():
            pairs.pack(fill="x", padx=12, pady=(8, 0))
        tk.Frame(self.body, bg="#FFFFFF", height=10).pack()
        if not self.folded:
            self.body.pack(fill="x")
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
        return True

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

    def _toggle(self, save: bool = True) -> None:
        self.folded = not self.folded
        if self.body is not None:
            if self.folded:
                self.body.pack_forget()
            else:
                self.body.pack(fill="x")
        self.fold_btn.config(text=f"{'펴기' if self.folded else '접기'} {FOLD_KEY_NAME}")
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
