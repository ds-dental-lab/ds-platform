# -*- coding: utf-8 -*-
r"""밀링 파일 분류기 (2026-12-09, 인계 메모 docs/handoff/2026-12-09-밀링-파일-자동-분류.md).

디자인 PC 의 **보내기 폴더**에 넣은 STL 을 CAM PC 의 `{쉐이드}_{두께}T` 폴더로 복사합니다.
규칙(두께·기울임·쉐이드)은 mill_rules.py 에 있고, 여기는 **파일을 옮기는 일**만 합니다.

    보내기 폴더/               ← 사람이 STL 을 넣는 곳
        완료/                  ← CAM PC 로 복사가 끝난 원본
        수동 확인/              ← 못 나눈 것 + 까닭을 적은 메모(.txt)
        분류기록.csv            ← 한 건에 한 줄

★ **보내기 폴더에 넣은 것만** 처리합니다. CAD-Data 전체를 지켜보지 않습니다.
★ **덮어쓰지 않습니다.** 같은 이름이 있으면 _2, _3.
★ **CAM PC 에 못 쓰면 그대로 둡니다.** 보내기 폴더에 남겨 두고 다음 바퀴에 다시 해 봅니다 —
  꺼진 PC 때문에 수동 확인으로 보내면 사람이 까닭을 헛짚습니다.
★ 복사 중인 파일을 집지 않습니다 — 크기가 **두 바퀴 연속 같을 때** 처리합니다.
★ 이 프로그램은 **사용자가 디자인 PC 에서 직접 띄웁니다.** 시작프로그램 등록은 여기서 하지 않습니다.

쓰는 법
    python mill_sort.py            # 계속 돕니다 (10초마다)
    python mill_sort.py --once     # 한 바퀴만
    python mill_sort.py --dry      # 옮기지 않고 어디로 갈지만 말합니다
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import shutil
import sys
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import mill_rules as rules

#: 설정 파일 — 처음 돌리면 빈 틀을 만들어 두고 멈춥니다
SETTINGS_FILE = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow" / "mill_sort.json"
DONE_DIR = "완료"
MANUAL_DIR = "수동 확인"
LOG_NAME = "분류기록.csv"
LOG_HEAD = ["시각", "파일", "치아", "Height", "계산T", "경계", "쉐이드", "기울임표시", "보낸곳", "사유"]


@dataclass
class Settings:
    #: 보내기 폴더 (디자인 PC)
    outbox: Path
    #: CAM PC 공유 폴더 — 이 아래에 A2_14T 같은 폴더가 생깁니다
    cam: Path
    #: exocad 의 CAD-Data
    cad_data: Path
    scale: float = rules.SCALE
    margin: float = rules.MARGIN
    near: float = rules.NEAR
    tilt_max: float = rules.TILT_MAX
    tilt_over: float = rules.TILT_OVER
    seconds: float = 10.0


TEMPLATE = {
    "보내기폴더": "",
    "CAM공유폴더": "",
    "CAD-Data": "",
    "수축배율": rules.SCALE,
    "여유mm": rules.MARGIN,
    "경계표시mm": rules.NEAR,
    "기울임한도": rules.TILT_MAX,
    "초과건기울임한도": rules.TILT_OVER,
    "주기초": 10,
}


class SettingsError(RuntimeError):
    pass


def load_settings(path: Path = SETTINGS_FILE) -> Settings:
    """설정을 읽습니다. 없으면 빈 틀을 만들고, 빈 칸이 있으면 무엇이 비었는지 말합니다"""
    if not path.exists():
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(TEMPLATE, ensure_ascii=False, indent=1), encoding="utf-8")
        except OSError as e:
            raise SettingsError(f"설정 파일을 만들지 못했습니다: {path} ({e})") from e
        raise SettingsError(f"설정 파일을 새로 만들었습니다. 폴더 세 곳을 적고 다시 돌려 주세요: {path}")
    try:
        got = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as e:
        raise SettingsError(f"설정 파일을 읽지 못했습니다: {path} ({e})") from e
    empty = [k for k in ("보내기폴더", "CAM공유폴더", "CAD-Data") if not str(got.get(k) or "").strip()]
    if empty:
        raise SettingsError(f"설정 파일의 {', '.join(empty)} 칸이 비어 있습니다: {path}")

    def num(key: str, default: float) -> float:
        try:
            return float(got.get(key, default))
        except (TypeError, ValueError):
            raise SettingsError(f"설정 파일의 {key} 가 숫자가 아닙니다: {got.get(key)!r}") from None

    s = Settings(
        outbox=Path(str(got["보내기폴더"]).strip()),
        cam=Path(str(got["CAM공유폴더"]).strip()),
        cad_data=Path(str(got["CAD-Data"]).strip()),
        scale=num("수축배율", rules.SCALE),
        margin=num("여유mm", rules.MARGIN),
        near=num("경계표시mm", rules.NEAR),
        tilt_max=num("기울임한도", rules.TILT_MAX),
        tilt_over=num("초과건기울임한도", rules.TILT_OVER),
        seconds=max(2.0, num("주기초", 10)),
    )
    if s.scale < 1.0 or s.margin < 0:
        raise SettingsError(f"수축배율은 1 이상, 여유는 0 이상이어야 합니다 (지금 {s.scale}, {s.margin})")
    if not s.outbox.is_dir():
        raise SettingsError(f"보내기 폴더가 없습니다: {s.outbox}")
    if not s.cad_data.is_dir():
        raise SettingsError(f"CAD-Data 폴더가 없습니다: {s.cad_data}")
    return s


# ---------------------------------------------------------------- 한 건

def _points(stl: Path):
    """STL 의 점들. 못 읽으면 None — 기울임 표시만 빠지고 분류는 됩니다"""
    try:
        import numpy as np  # noqa: PLC0415

        from stl_render import load_stl  # noqa: PLC0415

        return np.asarray(load_stl(stl)).reshape(-1, 3)
    except Exception:  # noqa: BLE001 — 깨진 STL 이어도 Height 로는 나눕니다
        return None


def _log(outbox: Path, row: list) -> None:
    path = outbox / LOG_NAME
    new = not path.exists()
    try:
        with path.open("a", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f)
            if new:
                w.writerow(LOG_HEAD)
            w.writerow(row)
    except OSError:
        pass  # 기록을 엑셀로 열어 둔 채여도 분류는 멈추지 않습니다


def _row(stl_name: str, v: rules.Verdict | None, where: str, why: str) -> list:
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if v is None:
        return [now, stl_name, "", "", "", "", "", "", where, why]
    return [
        now, stl_name, "-".join(str(t) for t in v.teeth), f"{v.height:.2f}",
        f"{v.size}T" if v.size else "초과", "경계" if v.near else "", v.shade,
        v.tilt.tag or v.tilt.note, where, why,
    ]


def _to_manual(stl: Path, s: Settings, why: str, v: rules.Verdict | None, say) -> str:
    """수동 확인으로 옮기고 까닭을 옆에 적습니다"""
    folder = s.outbox / MANUAL_DIR
    folder.mkdir(exist_ok=True)
    target = rules.free_name(folder, stl.name)
    shutil.move(str(stl), str(target))
    lines = [f"파일: {stl.name}", f"까닭: {why}"]
    if v is not None:
        lines.append(f"Height: {v.height:.2f}mm · 치아 {'-'.join(str(t) for t in v.teeth) or '?'} · 쉐이드 {v.shade}")
    try:
        target.with_suffix(".txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    except OSError:
        pass
    _log(s.outbox, _row(stl.name, v, MANUAL_DIR, why))
    say(f"수동 확인: {stl.name} — {why}")
    return "manual"


def handle(stl: Path, s: Settings, say=print, dry: bool = False) -> str:
    """
    STL 하나. 돌려주는 값 — 'sent' · 'manual' · 'retry'(CAM PC 에 못 씀, 그대로 둠)
    """
    found = rules.find_entry(s.cad_data, stl.name)
    if found is None:
        if dry:
            say(f"[미리보기] {stl.name} → 수동 확인 (원본 케이스 없음)")
            return "manual"
        return _to_manual(stl, s, "원본 케이스 없음", None, say)

    case_dir, entry = found
    v = rules.judge(
        stl.name, entry, rules.read_mark(case_dir), _points(stl),
        scale=s.scale, margin=s.margin, near=s.near, tilt_max=s.tilt_max, tilt_over=s.tilt_over,
    )
    if v.manual:
        if dry:
            say(f"[미리보기] {stl.name} → 수동 확인 ({v.problem})")
            return "manual"
        return _to_manual(stl, s, v.problem, v, say)

    # ★ 경계에 붙은 것은 이름에도 표시합니다 — 기록에만 적으면 깎는 사람이 못 봅니다
    name = rules.tagged_name(v.name, "(경계)") if v.near else v.name
    if dry:
        say(f"[미리보기] {stl.name} → {v.folder}/{name} (Height {v.height:.2f})")
        return "sent"

    try:
        folder = s.cam / v.folder
        folder.mkdir(parents=True, exist_ok=True)
        target = rules.free_name(folder, name)
        shutil.copy2(str(stl), str(target))
        if target.stat().st_size != stl.stat().st_size:
            target.unlink(missing_ok=True)
            raise OSError("복사한 크기가 원본과 다릅니다")
    except OSError as e:
        say(f"CAM PC 에 쓰지 못했습니다 — 그대로 두고 다시 해 봅니다: {stl.name} ({e})")
        return "retry"

    # 옆 메모 — 원래 이름과 근거. 못 적어도 복사는 끝난 것입니다
    memo = [
        f"원래 파일: {stl.name}",
        f"치아: {'-'.join(str(t) for t in v.teeth) or '?'}",
        f"Height {v.height:.2f}mm × {s.scale:g} + {s.margin:g} = {v.height * s.scale + s.margin:.2f} → {v.size}T",
        f"쉐이드: {v.shade}",
    ]
    if v.near:
        memo.append(f"경계: {v.size}T 한계({rules.limit_of(v.size, s.scale, s.margin):.2f}mm)까지 {s.near:g}mm 이내")
    if v.tilt.tag:
        memo.append(f"기울임: {v.tilt.degrees:g}도면 높이 {v.tilt.height:.2f}mm → {v.tilt.size}T 가능 (언더컷은 안 봤습니다)")
    try:
        target.with_suffix(".txt").write_text("\n".join(memo) + "\n", encoding="utf-8")
    except OSError:
        pass

    done = s.outbox / DONE_DIR
    done.mkdir(exist_ok=True)
    shutil.move(str(stl), str(rules.free_name(done, stl.name)))
    _log(s.outbox, _row(stl.name, v, f"{v.folder}/{target.name}", ""))
    say(f"보냈습니다: {stl.name} → {v.folder}/{target.name}")
    return "sent"


# ---------------------------------------------------------------- 바퀴

def waiting(outbox: Path) -> list[Path]:
    """보내기 폴더 바로 아래의 STL — 완료·수동 확인 안의 것은 안 봅니다"""
    try:
        return sorted(p for p in outbox.iterdir() if p.is_file() and p.suffix.lower() == ".stl")
    except OSError:
        return []


def sweep(s: Settings, seen: dict[str, int], say=print, dry: bool = False, settle: bool = True) -> dict[str, int]:
    """
    한 바퀴. seen 은 지난 바퀴의 (이름 → 크기) — 크기가 지난번과 같은 것만 처리합니다.
    settle False 면 기다리지 않고 바로 처리합니다(--once 로 손으로 돌릴 때).
    돌려주는 값은 다음 바퀴에 넘길 seen.
    """
    now: dict[str, int] = {}
    for stl in waiting(s.outbox):
        try:
            size = stl.stat().st_size
        except OSError:
            continue
        if size == 0 or (settle and seen.get(stl.name) != size):
            now[stl.name] = size
            continue
        try:
            got = handle(stl, s, say, dry)
        except OSError as e:
            say(f"옮기지 못했습니다 — 다음 바퀴에 다시 해 봅니다: {stl.name} ({e})")
            got = "retry"
        if got == "retry" or dry:
            now[stl.name] = size
    return now


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="밀링 파일 분류기")
    ap.add_argument("--once", action="store_true", help="한 바퀴만 돌고 끝냅니다")
    ap.add_argument("--dry", action="store_true", help="옮기지 않고 어디로 갈지만 말합니다")
    ap.add_argument("--settings", type=Path, default=SETTINGS_FILE)
    args = ap.parse_args(argv)

    try:
        s = load_settings(args.settings)
    except SettingsError as e:
        print(e)
        return 2

    print(f"보내기 폴더: {s.outbox}")
    print(f"CAM 공유 폴더: {s.cam}")
    print(f"수축배율 {s.scale:g} · 여유 {s.margin:g}mm · 기울임 한도 {s.tilt_max:g}도")
    if args.once or args.dry:
        sweep(s, {}, dry=args.dry, settle=False)
        return 0

    from watch_common import single_instance  # noqa: PLC0415

    if not single_instance("mill_sort"):
        print("이미 돌고 있습니다.")
        return 0
    seen: dict[str, int] = {}
    while True:
        seen = sweep(s, seen)
        time.sleep(s.seconds)


if __name__ == "__main__":
    sys.exit(main())
