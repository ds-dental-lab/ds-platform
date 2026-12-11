# -*- coding: utf-8 -*-
r"""밀링 파일 분류의 **규칙** (2026-12-09, 인계 메모 docs/handoff/2026-12-09-밀링-파일-자동-분류.md).

디자인 PC 의 보내기 폴더에 넣은 STL 을 CAM PC 의 `{쉐이드}_{두께}T` 폴더로 나눕니다.
이 파일은 **계산만** 합니다 — 파일을 옮기는 것은 mill_sort.py.

★ 두께는 exocad 가 적어 둔 **Height**(삽입 방향 0도에서의 높이, STL 의 Z 범위와 같음)로 정합니다.
    Height × 배율 + 여유  →  10/12/14/16/18T 중 들어가는 가장 얇은 것
  배율(1.24)은 소결 수축, 여유(0.6mm)는 위아래 남기는 두께. 둘 다 설정값입니다.
★ **재고는 따지지 않습니다.** 어느 블록이 남았는지는 사람이 압니다.
★ 기울임은 **표시만** 합니다. 분류는 0도 높이로 하고, 기울이면 한 단계 얇은 블록에 들어가는
  경우 파일 이름 끝에 "(14T가능_14도)" 를 붙여 사람이 고르게 합니다. 언더컷은 계산하지 않습니다.
★ 쉐이드는 constructionInfo 의 MaterialColor 를 **안 씁니다**(늘 '---'). 덴플로우에서 보낼 때
  케이스 폴더에 남긴 denflow.json 을 읽습니다. 환자 이름으로 찾지 않습니다.
"""
from __future__ import annotations

import json
import math
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

#: 블록 두께(T, mm) — 얇은 것부터
SIZES: tuple[int, ...] = (10, 12, 14, 16, 18, 20, 22, 25, 30)  # 사용자가 쓰는 디스크 (2026-12-11 사진)
#: ★ 1.24 · 0.6 은 사용자가 정한 값 (2026-12-11 "1.24배에 0.6으로 하자") — 그전 1.25 · 1.0 은 내가 넣은 임시값
#: 소결 수축 배율 · 위아래 여유(mm) · 경계 표시 폭(mm) — 설정 파일로 바꿉니다
SCALE = 1.24
MARGIN = 0.6
NEAR = 0.3
#: 기울임 한도(도) — 표시용 · 18T 를 넘는 건을 더 돌려 보는 한도
TILT_MAX = 20.0
TILT_OVER = 45.0
#: 쉐이드를 모를 때의 폴더 이름 앞부분
NO_SHADE = "쉐이드없음"
#: 케이스 폴더에 남기는 덴플로우 표시 파일
MARK_FILE = "denflow.json"


# ---------------------------------------------------------------- 두께

def limit_of(size: int, scale: float = SCALE, margin: float = MARGIN) -> float:
    """그 블록에 들어가는 가장 큰 Height(mm). 14T → (14 - 0.6) / 1.24 = 10.81"""
    return (size - margin) / scale


def thickness_for(height: float, scale: float = SCALE, margin: float = MARGIN,
                  sizes: tuple[int, ...] = SIZES) -> int | None:
    """
    Height 가 들어가는 가장 얇은 블록(T). 가장 두꺼운 것도 넘으면 None.

    ★ 경계는 **포함**입니다 (8.8mm → 12T). 계산 오차로 경계 바로 위가 되지 않게 아주 작은 틈을 둡니다.
    """
    need = height * scale + margin
    for size in sorted(sizes):
        if need <= size + 1e-9:
            return size
    return None


def near_limit(height: float, scale: float = SCALE, margin: float = MARGIN,
               sizes: tuple[int, ...] = SIZES, near: float = NEAR) -> bool:
    """
    고른 블록의 한계에 바짝 붙었는가 (한계까지 near mm 이내).

    ★ 한 단계 아래로 떨어질 뻔한 쪽이 아니라 **지금 블록에 겨우 들어간 쪽**을 표시합니다 —
      그때가 깎다가 모자랄 수 있는 때입니다.
    """
    size = thickness_for(height, scale, margin, sizes)
    if size is None:
        return False
    return limit_of(size, scale, margin) - height <= near + 1e-9


# ---------------------------------------------------------------- 기울임 (표시용)

def _directions(max_deg: float, step_deg: float = 1.0, around: int = 72) -> tuple[np.ndarray, np.ndarray]:
    """Z 축에서 max_deg 까지 기울인 방향들 — (방향 N×3, 그 기울임 각도 N)"""
    dirs = [(0.0, 0.0, 1.0)]
    tilts = [0.0]
    deg = step_deg
    while deg <= max_deg + 1e-9:
        t = math.radians(deg)
        for k in range(around):
            a = 2 * math.pi * k / around
            dirs.append((math.sin(t) * math.cos(a), math.sin(t) * math.sin(a), math.cos(t)))
            tilts.append(deg)
        deg += step_deg
    return np.asarray(dirs, dtype=np.float64), np.asarray(tilts, dtype=np.float64)


def _heights(pts: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    """방향마다 잰 높이 (가장 먼 점 − 가장 가까운 점)"""
    out = np.empty(len(dirs), dtype=np.float64)
    for i in range(0, len(dirs), 128):
        proj = pts @ dirs[i:i + 128].T
        out[i:i + 128] = proj.max(axis=0) - proj.min(axis=0)
    return out


def _around(tilt0: float, az0: float, dt: float, da: float, steps: int, max_deg: float) -> np.ndarray:
    """(tilt0, az0) 둘레의 촘촘한 방향들 — 줄마다 (x, y, z, 기울임)"""
    out = []
    for i in range(-steps, steps + 1):
        t = min(max(tilt0 + i * dt, 0.0), max_deg)
        tr = math.radians(t)
        for j in range(-steps, steps + 1):
            a = math.radians(az0 + j * da)
            out.append((math.sin(tr) * math.cos(a), math.sin(tr) * math.sin(a), math.cos(tr), t, az0 + j * da))
    return np.asarray(out, dtype=np.float64)


def min_height(points: np.ndarray, max_deg: float = TILT_MAX) -> tuple[float, float]:
    """
    max_deg 안에서 기울였을 때의 **가장 낮은 높이**와 그때의 각도(도, 반올림한 정수).

    ★ 높이 = 그 방향으로 잰 물체의 폭 (가장 먼 점 − 가장 가까운 점). 볼록껍질을 따로 만들지 않아도
      모든 점으로 재면 같은 값입니다.
    ★ 세 번 훑습니다 — 1도·둘레 5도로 전체를, 가장 낮았던 세 곳 둘레를 0.25도·1도로, 그 가운데
      가장 낮은 곳을 0.05도·0.2도로. 둘레 5도만으로는 길쭉한 브릿지에서 0.1mm 가 어긋났습니다(6본 실측).
    ★ 0도보다 **확실히 낮을 때만**(0.005mm) 기울인 값을 냅니다. 같으면 0도 — 덜 기울일수록 언더컷이 적습니다.
    """
    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    if len(pts) == 0:
        return 0.0, 0.0
    pts = np.unique(np.round(pts, 4), axis=0)
    flat = float(pts[:, 2].max() - pts[:, 2].min())
    if max_deg <= 0:
        return flat, 0.0

    around = 72
    dirs, tilts = _directions(max_deg, around=around)
    h = _heights(pts, dirs)
    best = (flat, 0.0, 0.0)  # 높이 · 기울임 · 둘레 각
    for i in np.argsort(h)[:3]:
        if i == 0:
            continue
        fine = _around(float(tilts[i]), 360.0 * ((i - 1) % around) / around, 0.25, 1.0, 5, max_deg)
        fh = _heights(pts, fine[:, :3])
        k = int(np.argmin(fh))
        if fh[k] < best[0] - 0.005:
            best = (float(fh[k]), float(fine[k, 3]), float(fine[k, 4]))
    if best[1] > 0:
        fine = _around(best[1], best[2], 0.05, 0.2, 5, max_deg)
        fh = _heights(pts, fine[:, :3])
        k = int(np.argmin(fh))
        if fh[k] < best[0]:
            best = (float(fh[k]), float(fine[k, 3]), float(fine[k, 4]))
    if best[1] <= 0:
        return flat, 0.0
    return best[0], float(max(1, round(best[1])))


@dataclass
class Tilt:
    """기울임 표시 — 분류에는 쓰지 않습니다"""
    #: 파일 이름 끝에 붙일 글 ('(14T가능_14도)') — 없으면 ''
    tag: str = ""
    #: 사유에 적을 글 ('42도면 18T 가능') — 없으면 ''
    note: str = ""
    height: float = 0.0
    degrees: float = 0.0
    size: int | None = None


def tilt_hint(points: np.ndarray, flat_size: int | None, scale: float = SCALE, margin: float = MARGIN,
              sizes: tuple[int, ...] = SIZES, tilt_max: float = TILT_MAX, tilt_over: float = TILT_OVER) -> Tilt:
    """
    기울이면 더 얇은 블록에 들어가는가.

    - 들어가는 블록이 있을 때(flat_size): tilt_max 안에서 한 단계 이상 내려가면 tag 를 답니다.
    - 18T 를 넘을 때(flat_size None): tilt_over 까지 돌려 보고, 들어가는 각도가 있으면 note 에 적습니다.
      이때도 폴더는 **수동 확인**입니다 — 그만큼 기울여도 되는지는 사람이 봅니다.

    ★★ **90도 눕혀서 재지 마십시오** (2026-12-11 에 한 번 넣었다가 뺌). 엑소캐드의 STL 은 삽입 방향이 Z 로
      돌려져 저장됩니다(constructionInfo 의 ExportInformation=RotateToAxisInsertion, Tooth/Axis=(0,0,1)) —
      Height 는 삽입 방향으로 잰 진짜 높이입니다. 높이 14~20mm 로 넘는 것들은 누운 파일이 아니라
      **스크류 홀이 뚫린 임플란트 왁스업**(MergedWaxupSLM)이었습니다 — 위에서 보면 구멍이 보입니다.
      가장 얇은 방향(협설 폭 ≈11mm)으로 눕히면 구멍이 옆을 봅니다. 다른 회사 프로그램의 「Upright NO」도 같은 착시.
    """
    if flat_size is not None:
        h, deg = min_height(points, tilt_max)
        size = thickness_for(h, scale, margin, sizes)
        if size is not None and size < flat_size and deg > 0:
            return Tilt(tag=f"({size}T가능_{deg:g}도)", height=h, degrees=deg, size=size)
        return Tilt(height=h, degrees=deg, size=size)

    h, deg = min_height(points, tilt_over)
    size = thickness_for(h, scale, margin, sizes)
    if size is not None:
        return Tilt(note=f"{deg:g}도면 {size}T 가능", height=h, degrees=deg, size=size)
    return Tilt(height=h, degrees=deg, size=None)


# ---------------------------------------------------------------- 쉐이드

@dataclass
class Shade:
    #: 폴더 이름에 쓸 쉐이드 ('A2'). 모르면 NO_SHADE
    name: str = NO_SHADE
    #: 수동 확인으로 보낼 까닭 — 없으면 ''
    problem: str = ""


def clean_shade(text: object) -> str:
    """폴더 이름에 쓸 수 있게 — 앞뒤 공백을 떼고, 폴더에 못 쓰는 글자를 뺍니다"""
    s = re.sub(r'[\\/:*?"<>|\s]+', "", str(text or "")).strip(". ")
    return s


def shade_for(teeth: list[int], mark: dict | None) -> Shade:
    """
    이 STL(치아들)의 쉐이드.

    ★ denflow.json 이 없거나 그 치아의 쉐이드가 없으면 **쉐이드없음** — 막지 않습니다(덴플로우를
      거치지 않은 케이스도 두께로는 나눠야 합니다).
    ★ **한 덩어리 안에 쉐이드가 섞이면 수동 확인** — 블록은 한 색입니다. 한 치아의 치경부와 절단부가
      다르게 적힌 것도 섞인 것입니다(주문 줄의 약 8%, 2026-12-09) — 어느 쪽 블록으로 깎을지는 사람이 정합니다.
    ★ 쉐이드가 적힌 치아와 안 적힌 치아가 섞이면, 적힌 것이 하나로 모일 때 그것을 씁니다
      (브릿지의 폰틱에는 쉐이드를 안 적는 일이 흔합니다).
    """
    found: set[str] = set()
    want = set(teeth)
    for t in (mark or {}).get("teeth") or []:
        try:
            number = int(t.get("number"))
        except (TypeError, ValueError, AttributeError):
            continue
        if number not in want:
            continue
        for key in ("cervical", "incisal", "shade"):
            shade = clean_shade(t.get(key))
            if shade:
                found.add(shade)
    if not found:
        return Shade()
    if len(found) > 1:
        return Shade(problem=f"쉐이드가 섞여 있습니다 ({', '.join(sorted(found))})")
    return Shade(name=next(iter(found)))


def read_mark(case_dir: Path) -> dict | None:
    """케이스 폴더의 denflow.json. 없거나 깨졌으면 None"""
    try:
        got = json.loads((case_dir / MARK_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return got if isinstance(got, dict) else None


def make_mark(order: dict) -> dict:
    """
    런처가 케이스 폴더에 남길 것 — 주문 id 와 치아별 쉐이드.

    ★ **환자 이름·생년월일을 넣지 않습니다.** 이 파일은 케이스 폴더에 오래 남고, 분류기는 이름이 필요 없습니다.
    ★ 서버가 shades 를 안 주는 옛 판이어도 치아 번호만으로 적습니다 — 그러면 쉐이드없음으로 나뉩니다.
    """
    shades: dict[int, dict] = {}
    for s in order.get("shades") or []:
        try:
            shades[int(s.get("tooth"))] = s
        except (TypeError, ValueError, AttributeError):
            continue
    teeth = []
    for t in order.get("teeth") or []:
        try:
            number = int(t.get("number"))
        except (TypeError, ValueError, AttributeError):
            continue
        s = shades.get(number) or {}
        teeth.append({"number": number, "cervical": clean_shade(s.get("cervical")), "incisal": clean_shade(s.get("incisal"))})
    return {"orderId": str(order.get("orderId") or ""), "orderNo": str(order.get("orderNo") or ""), "teeth": teeth}


def write_mark(case_dir: Path, order: dict) -> Path:
    """케이스 폴더에 denflow.json 을 씁니다 (런처가 부릅니다)"""
    target = case_dir / MARK_FILE
    target.write_text(json.dumps(make_mark(order), ensure_ascii=False, indent=1), encoding="utf-8")
    return target


# ---------------------------------------------------------------- 원본 케이스 찾기

@dataclass
class Entry:
    """constructionInfo 의 ConstructionFile 한 줄"""
    filename: str
    height: float
    teeth: list[int] = field(default_factory=list)
    part: str = ""


def read_entries(info: Path) -> list[Entry]:
    """
    constructionInfo 의 파일 목록.

    ★ 루트 태그 철자는 **ConstuctionInfo**(r 이 빠짐). 태그 이름에 기대지 않고 ConstructionFile 을 찾습니다.
    ★ crown_cad 말고 waxup_slm_cad 같은 것도 있습니다 — 파일 이름 끝 글자로 고르지 않습니다.
    """
    try:
        root = ET.fromstring(info.read_bytes())
    except (OSError, ET.ParseError):
        return []
    out: list[Entry] = []
    for node in root.iter("ConstructionFile"):
        name = (node.findtext("Filename") or "").strip()
        try:
            height = float(node.findtext("Height") or "")
        except ValueError:
            continue
        if not name or not math.isfinite(height) or height <= 0:
            continue
        teeth = []
        for n in node.findall("./ToothNumbers/int"):
            try:
                teeth.append(int(n.text or ""))
            except ValueError:
                pass
        out.append(Entry(name, height, teeth, (node.findtext("PartType") or "").strip()))
    return out


def find_entry(cad_data: Path, stl_name: str) -> tuple[Path, Entry] | None:
    """
    STL 파일 이름으로 원본 케이스를 찾습니다 — (케이스 폴더, 그 파일의 줄).

    ★ 이름이 **글자 그대로 같은** 줄만 받습니다(대소문자만 무시). 비슷한 이름으로 넘겨짚지 않습니다 —
      다른 케이스의 높이로 블록을 고르면 깎다가 모자랍니다.
    ★ 같은 이름이 두 케이스에 있으면 **가장 최근에 고친 케이스**를 씁니다(같은 날 다시 보낸 _2 폴더).
    """
    want = stl_name.strip().lower()
    hits: list[tuple[float, Path, Entry]] = []
    try:
        folders = [d for d in cad_data.iterdir() if d.is_dir()]
    except OSError:
        return None
    for folder in folders:
        # 빠른 길 — 그 파일이 폴더에 실제로 있는 케이스만 엽니다
        if not (folder / stl_name).exists():
            continue
        for info in folder.glob("*.constructionInfo"):
            for e in read_entries(info):
                if e.filename.lower() == want:
                    try:
                        hits.append((info.stat().st_mtime, folder, e))
                    except OSError:
                        hits.append((0.0, folder, e))
    if not hits:
        return None
    hits.sort(key=lambda h: h[0], reverse=True)
    return hits[0][1], hits[0][2]


# ---------------------------------------------------------------- 이름

def folder_name(shade: str, size: int) -> str:
    """'A2_14T' · '쉐이드없음_14T' — 두께는 두 자리"""
    return f"{shade or NO_SHADE}_{size:02d}T"


def tagged_name(stl_name: str, tag: str) -> str:
    """'이름.stl' + '(14T가능_14도)' → '이름(14T가능_14도).stl'"""
    p = Path(stl_name)
    return f"{p.stem}{tag}{p.suffix}" if tag else stl_name


def free_name(folder: Path, name: str) -> Path:
    """같은 이름이 있으면 덮어쓰지 않고 _2, _3 …"""
    target = folder / name
    if not target.exists():
        return target
    p = Path(name)
    n = 2
    while (folder / f"{p.stem}_{n}{p.suffix}").exists():
        n += 1
    return folder / f"{p.stem}_{n}{p.suffix}"


# ---------------------------------------------------------------- 한 건의 판정

@dataclass
class Verdict:
    """STL 하나를 어디로 보낼지"""
    #: 보낼 폴더 이름. 수동 확인이면 ''
    folder: str = ""
    #: 복사본의 파일 이름 (기울임 표시가 붙을 수 있음)
    name: str = ""
    #: 수동 확인으로 보낼 까닭. 없으면 ''
    problem: str = ""
    #: 기록에 남길 것
    height: float = 0.0
    size: int | None = None
    near: bool = False
    shade: str = ""
    tilt: Tilt = field(default_factory=Tilt)
    teeth: list[int] = field(default_factory=list)

    @property
    def manual(self) -> bool:
        return bool(self.problem)


def judge(stl_name: str, entry: Entry, mark: dict | None, points: np.ndarray | None,
          scale: float = SCALE, margin: float = MARGIN, sizes: tuple[int, ...] = SIZES,
          near: float = NEAR, tilt_max: float = TILT_MAX, tilt_over: float = TILT_OVER) -> Verdict:
    """
    한 건의 판정 — 두께 · 쉐이드 · 기울임 표시.

    ★ 순서: 두께가 넘치면 그것부터 수동 확인(쉐이드를 볼 것도 없습니다). 그다음 쉐이드 섞임.
    ★ STL 점을 못 읽었으면(points None) 기울임 표시만 빠집니다 — 분류는 Height 로 하므로 그대로 갑니다.
    """
    v = Verdict(name=stl_name, height=entry.height, teeth=list(entry.teeth))
    v.size = thickness_for(entry.height, scale, margin, sizes)
    shade = shade_for(entry.teeth, mark)
    v.shade = shade.name
    if points is not None and len(points):
        v.tilt = tilt_hint(points, v.size, scale, margin, sizes, tilt_max, tilt_over)

    if v.size is None:
        top = max(sizes)
        v.problem = f"{top}T 초과 (Height {entry.height:.2f}mm)"
        if v.tilt.note:
            v.problem += f" — {v.tilt.note}"
        return v
    if shade.problem:
        v.problem = shade.problem
        return v

    v.near = near_limit(entry.height, scale, margin, sizes, near)
    v.folder = folder_name(shade.name, v.size)
    v.name = tagged_name(stl_name, v.tilt.tag)
    return v
