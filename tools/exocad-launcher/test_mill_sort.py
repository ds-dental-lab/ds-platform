# -*- coding: utf-8 -*-
"""밀링 파일 분류 — 규칙(mill_rules)과 옮기기(mill_sort)"""
import json
import math
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import mill_rules as rules
import mill_sort


def box_points(w: float, d: float, h: float, tilt_deg: float = 0.0) -> np.ndarray:
    """w×d×h 상자의 꼭짓점. tilt_deg 만큼 X 축으로 기울입니다"""
    pts = np.array([[x, y, z] for x in (0, w) for y in (0, d) for z in (0, h)], dtype=np.float64)
    t = math.radians(tilt_deg)
    rot = np.array([[1, 0, 0], [0, math.cos(t), -math.sin(t)], [0, math.sin(t), math.cos(t)]])
    return pts @ rot.T


def write_stl(path: Path, pts: np.ndarray) -> None:
    """점들로 아무 삼각형이나 엮은 이진 STL — 높이 계산에는 점만 쓰입니다"""
    tris = [(pts[i], pts[(i + 1) % len(pts)], pts[(i + 2) % len(pts)]) for i in range(len(pts))]
    with path.open("wb") as f:
        f.write(b"\0" * 80 + struct.pack("<I", len(tris)))
        for a, b, c in tris:
            f.write(struct.pack("<12fH", 0, 0, 0, *a, *b, *c, 0))


def write_case(cad: Path, folder: str, files: list[tuple[str, float, list[int]]], mark: dict | None = None) -> Path:
    """CAD-Data 안에 케이스 폴더 하나 — constructionInfo 와 (있으면) denflow.json"""
    d = cad / folder
    d.mkdir(parents=True)
    body = "".join(
        f"<ConstructionFile><Filename>{n}</Filename><MaterialColor>---</MaterialColor><Height>{h}</Height>"
        f"<ToothNumbers>{''.join(f'<int>{t}</int>' for t in teeth)}</ToothNumbers><PartType>Crown</PartType></ConstructionFile>"
        for n, h, teeth in files
    )
    # ★ 루트 태그 철자는 실제 파일 그대로 (r 이 빠진 ConstuctionInfo)
    (d / f"{folder}.constructionInfo").write_text(
        f'<?xml version="1.0" encoding="utf-8"?><ConstuctionInfo><ConstructionFileList>{body}</ConstructionFileList></ConstuctionInfo>',
        encoding="utf-8",
    )
    for n, _, _ in files:
        (d / n).write_bytes(b"x")
    if mark is not None:
        (d / rules.MARK_FILE).write_text(json.dumps(mark), encoding="utf-8")
    return d


class Thickness(unittest.TestCase):
    def test_limits(self):
        # 1.24배 · 여유 0.6 (사용자 2026-12-11 "1.24배에 0.6으로 하자") — (T − 0.6) / 1.24
        for size, limit in ((10, 7.5806), (12, 9.1935), (14, 10.8065), (16, 12.4194), (18, 14.0323)):
            limit = (size - 0.6) / 1.24 if abs((size - 0.6) / 1.24 - limit) < 1e-4 else limit
            self.assertAlmostEqual(rules.limit_of(size), limit, places=6)
            self.assertEqual(rules.thickness_for(limit), size)          # 경계는 들어갑니다
            self.assertNotEqual(rules.thickness_for(limit + 0.01), size)

    def test_handoff_numbers(self):
        """인계 메모의 실제 높이들 (2026-12-09) — 1.24 · 0.6 으로 바뀌며 10.54 와 12.19 는 한 단계 내려왔고 13.77 은 18T 에 들어옴"""
        for height, size in ((8.47, 12), (7.74, 12), (10.54, 14), (12.19, 16), (9.57, 14), (13.02, 18), (13.77, 18),
                             (14.10, 20), (17.10, 22), (20.50, 30)):      # 20·22·25·30 디스크 (사용자 2026-12-11)
            self.assertEqual(rules.thickness_for(height), size, height)
        for height in (23.80, 30.0):
            self.assertIsNone(rules.thickness_for(height), height)
        # 기울여서 낮아진 높이로는 한 단계 아래
        for height, size in ((10.16, 14), (11.21, 16), (8.40, 12), (11.29, 16), (11.33, 16), (13.02, 18)):
            self.assertEqual(rules.thickness_for(height), size, height)

    def test_settings_change_the_answer(self):
        self.assertEqual(rules.thickness_for(8.47, scale=1.20), 12)
        self.assertEqual(rules.thickness_for(8.47, scale=1.30, margin=1.5), 14)

    def test_near_limit(self):
        self.assertTrue(rules.near_limit(9.0))    # 12T 한계 9.19 까지 0.19
        self.assertFalse(rules.near_limit(8.47))  # 0.72
        self.assertFalse(rules.near_limit(7.7))   # 12T 에 막 들어온 쪽은 표시 안 함
        self.assertFalse(rules.near_limit(20.0))


class Tilt(unittest.TestCase):
    def test_flat_box_stays_flat(self):
        h, deg = rules.min_height(box_points(10, 10, 6), 20)
        self.assertAlmostEqual(h, 6.0, places=2)
        self.assertEqual(deg, 0.0)

    def test_finds_the_tilt_back(self):
        """12도 기울여 놓은 납작한 상자 — 12도 돌리면 원래 높이"""
        h, deg = rules.min_height(box_points(10, 10, 6, tilt_deg=12), 20)
        self.assertAlmostEqual(h, 6.0, delta=0.05)
        self.assertEqual(deg, 12.0)

    def test_stops_at_the_limit(self):
        h20, deg20 = rules.min_height(box_points(10, 10, 6, tilt_deg=30), 20)
        h45, deg45 = rules.min_height(box_points(10, 10, 6, tilt_deg=30), 45)
        self.assertEqual(deg20, 20.0)
        self.assertGreater(h20, 6.5)
        self.assertAlmostEqual(h45, 6.0, delta=0.05)
        self.assertEqual(deg45, 30.0)

    def test_hint_only_when_a_step_down(self):
        tilted = box_points(8, 8, 9.2, tilt_deg=15)   # 누우면 9.2 → 14T, 지금 0도 높이는 더 큼
        flat_h = float(tilted[:, 2].max() - tilted[:, 2].min())
        flat = rules.thickness_for(flat_h)
        hint = rules.tilt_hint(tilted, flat)
        self.assertEqual(flat, 16)
        self.assertEqual(hint.tag, "(14T가능_15도)")
        self.assertEqual(rules.tilt_hint(box_points(8, 8, 9.2), 14).tag, "")

    def test_over_18t_note(self):
        tilted = box_points(30, 30, 13.0, tilt_deg=40)   # 넓적해서 되돌려 눕히는 것 말고는 길이 없습니다
        hint = rules.tilt_hint(tilted, None)
        self.assertEqual(hint.note, "40도면 18T 가능")
        self.assertEqual(rules.tilt_hint(box_points(30, 30, 30), None).note, "")       # 어떻게 돌려도 안 들어감

    def test_tall_part_is_not_laid_down(self):
        """스크류 홀 임플란트 왁스업(높이 17.1, 협설 11) — 눕히면 16T 에 들어가도 **선 높이대로 22T** (2026-12-11)"""
        pts = box_points(25.8, 11.0, 17.1)
        v = rules.judge("w.stl", rules.Entry("w.stl", 17.1, [24, 25, 26]), None, pts)
        self.assertEqual((v.size, v.folder, v.manual), (22, "쉐이드없음_22T", False))


class Shades(unittest.TestCase):
    MARK = {"teeth": [
        {"number": 45, "cervical": "A2", "incisal": "A2"},
        {"number": 46, "cervical": "", "incisal": ""},
        {"number": 47, "cervical": "A3", "incisal": "A3"},
        {"number": 11, "cervical": "A3", "incisal": "A2"},
    ]}

    def test_one_shade(self):
        self.assertEqual(rules.shade_for([45], self.MARK).name, "A2")

    def test_pontic_without_shade_follows_the_rest(self):
        self.assertEqual(rules.shade_for([45, 46], self.MARK).name, "A2")

    def test_mixed_bridge_is_manual(self):
        got = rules.shade_for([45, 46, 47], self.MARK)
        self.assertIn("섞여", got.problem)

    def test_split_tooth_is_manual(self):
        self.assertIn("A2, A3", rules.shade_for([11], self.MARK).problem)

    def test_no_mark_is_not_a_problem(self):
        for mark in (None, {}, {"teeth": []}):
            got = rules.shade_for([45], mark)
            self.assertEqual((got.name, got.problem), (rules.NO_SHADE, ""))

    def test_mark_has_no_patient(self):
        """케이스 폴더에 남는 파일 — 이름·생년월일이 들어가면 안 됩니다"""
        order = {
            "orderId": "o1", "orderNo": "D-1", "patientName": "홍길동", "birth": "1990-01-01",
            "teeth": [{"number": 45, "type": "crown"}], "shades": [{"tooth": 45, "cervical": "A2", "incisal": "A2"}],
        }
        mark = rules.make_mark(order)
        text = json.dumps(mark, ensure_ascii=False)
        self.assertNotIn("홍길동", text)
        self.assertNotIn("1990", text)
        self.assertEqual(set(mark), {"orderId", "orderNo", "teeth"})
        self.assertEqual(rules.shade_for([45], mark).name, "A2")

    def test_old_server_without_shades(self):
        mark = rules.make_mark({"orderId": "o1", "teeth": [{"number": 45}]})
        self.assertEqual(rules.shade_for([45], mark).name, rules.NO_SHADE)


class Names(unittest.TestCase):
    def test_folder_name(self):
        self.assertEqual(rules.folder_name("A2", 14), "A2_14T")
        self.assertEqual(rules.folder_name(rules.NO_SHADE, 10), "쉐이드없음_10T")

    def test_tag_goes_before_the_suffix(self):
        self.assertEqual(rules.tagged_name("a-17-crown_cad.stl", "(14T가능_14도)"), "a-17-crown_cad(14T가능_14도).stl")

    def test_never_overwrites(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            self.assertEqual(rules.free_name(d, "a.stl").name, "a.stl")
            (d / "a.stl").write_bytes(b"1")
            self.assertEqual(rules.free_name(d, "a.stl").name, "a_2.stl")
            (d / "a_2.stl").write_bytes(b"1")
            self.assertEqual(rules.free_name(d, "a.stl").name, "a_3.stl")


class FindCase(unittest.TestCase):
    def test_exact_name_only(self):
        with tempfile.TemporaryDirectory() as d:
            cad = Path(d)
            write_case(cad, "2026-12-09_a", [("a-24-crown_cad.stl", 8.47, [24]), ("a-22-23-waxup_slm_cad.stl", 14.9, [22, 23])])
            got = rules.find_entry(cad, "a-22-23-waxup_slm_cad.stl")
            self.assertEqual(got[1].teeth, [22, 23])          # crown_cad 가 아니어도 찾습니다
            self.assertAlmostEqual(rules.find_entry(cad, "a-24-crown_cad.stl")[1].height, 8.47)
            self.assertIsNone(rules.find_entry(cad, "a-25-crown_cad.stl"))


class Sort(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.cad, self.out, self.cam = root / "CAD-Data", root / "보내기", root / "cam"
        for p in (self.cad, self.out, self.cam):
            p.mkdir()
        self.s = mill_sort.Settings(outbox=self.out, cam=self.cam, cad_data=self.cad)
        self.said: list[str] = []

    def tearDown(self):
        self.tmp.cleanup()

    def drop(self, name: str, height: float, teeth: list[int], mark: dict | None = None, tilt: float = 0.0) -> Path:
        write_case(self.cad, f"case_{name[:-4]}", [(name, height, teeth)], mark)
        p = self.out / name
        write_stl(p, box_points(8, 8, height, tilt_deg=tilt))
        return p

    def run_once(self, s=None):
        return mill_sort.sweep(s or self.s, {}, say=self.said.append, settle=False)

    def test_abutment_stays_out_of_the_mill(self):
        """어버트먼트는 밀링기로 안 갑니다 — 보내기 폴더의 「어버트먼트 외주」에 constructionInfo 와 함께 (2026-12-11)"""
        p = self.drop("x-26-abutment_cad.stl", 9.6, [26])
        info = next((self.cad / "case_x-26-abutment_cad").glob("*.constructionInfo"))
        info.write_text(info.read_text(encoding="utf-8").replace("<PartType>Crown", "<PartType>Abutment"), encoding="utf-8")
        self.run_once()
        folder = self.out / mill_sort.ABUTMENT_DIR
        self.assertTrue((folder / p.name).exists())
        self.assertEqual(len(list(folder.glob("*.constructionInfo"))), 1)
        self.assertEqual([d.name for d in self.cam.iterdir() if d.is_dir()], [])   # CAM 쪽엔 아무것도 없음
        self.assertFalse(p.exists())

    def test_waxup_goes_to_the_mill(self):
        """왁스업은 크라운처럼 블록으로 (사용자 "왁스업 파일도 밀링기에 보낼 거고")"""
        self.drop("x-26-27-waxup_slm_cad.stl", 8.47, [26, 27])
        self.run_once()
        self.assertEqual(len(list(self.cam.glob("*_12T/x-26-27-waxup_slm_cad.stl"))), 1)

    def test_abutment_by_part_type_first(self):
        E = rules.Entry
        self.assertTrue(mill_sort.is_abutment(E("a.stl", 9, [26], "Abutment")))
        self.assertFalse(mill_sort.is_abutment(E("x-abutment_cad.stl", 9, [26], "Crown")))   # 종류가 적혀 있으면 그쪽
        self.assertTrue(mill_sort.is_abutment(E("x-abutment_cad.stl", 9, [26], "")))

    def test_sorted_into_shade_and_thickness(self):
        self.drop("a-24.stl", 8.47, [24], {"teeth": [{"number": 24, "cervical": "A2", "incisal": "A2"}]})
        self.run_once()
        self.assertTrue((self.cam / "A2_12T" / "a-24.stl").exists())
        self.assertTrue((self.cam / "A2_12T" / "a-24.txt").exists())
        self.assertTrue((self.out / "완료" / "a-24.stl").exists())
        self.assertFalse((self.out / "a-24.stl").exists())
        log = (self.out / mill_sort.LOG_NAME).read_text(encoding="utf-8-sig")
        self.assertIn("a-24.stl", log)
        self.assertIn("12T", log)

    def test_no_shade_still_sorted(self):
        self.drop("b-47.stl", 7.74, [47])
        self.run_once()
        self.assertTrue((self.cam / "쉐이드없음_12T" / "b-47.stl").exists())

    def test_over_18t_goes_manual_with_reason(self):
        write_case(self.cad, "case_c", [("c-bridge.stl", 26.0, [13, 12, 11, 21, 22, 23])])
        write_stl(self.out / "c-bridge.stl", box_points(40, 27, 26.0))     # 어느 쪽으로 눕혀도 넘음
        self.run_once()
        self.assertTrue((self.out / "수동 확인" / "c-bridge.stl").exists())
        self.assertIn("30T 초과", (self.out / "수동 확인" / "c-bridge.txt").read_text(encoding="utf-8"))
        self.assertEqual(list(self.cam.iterdir()), [])

    def test_unknown_case_goes_manual(self):
        write_stl(self.out / "stranger.stl", box_points(8, 8, 8))
        self.run_once()
        self.assertIn("원본 케이스 없음", (self.out / "수동 확인" / "stranger.txt").read_text(encoding="utf-8"))

    def test_mixed_shade_goes_manual(self):
        self.drop("d-45-46.stl", 9.57, [45, 46], {"teeth": [
            {"number": 45, "cervical": "A2", "incisal": "A2"}, {"number": 46, "cervical": "A3", "incisal": "A3"}]})
        self.run_once()
        self.assertTrue((self.out / "수동 확인" / "d-45-46.stl").exists())

    def test_same_name_is_not_overwritten(self):
        (self.cam / "쉐이드없음_12T").mkdir()
        (self.cam / "쉐이드없음_12T" / "b-47.stl").write_bytes(b"old")
        self.drop("b-47.stl", 7.74, [47])
        self.run_once()
        self.assertEqual((self.cam / "쉐이드없음_12T" / "b-47.stl").read_bytes(), b"old")
        self.assertTrue((self.cam / "쉐이드없음_12T" / "b-47_2.stl").exists())

    def test_cam_unreachable_leaves_file_in_place(self):
        blocker = Path(self.tmp.name) / "not-a-folder"
        blocker.write_bytes(b"")           # 폴더 자리에 파일 — 그 아래로는 못 만듭니다
        s = mill_sort.Settings(outbox=self.out, cam=blocker / "share", cad_data=self.cad)
        self.drop("b-47.stl", 7.74, [47])
        seen = self.run_once(s)
        self.assertTrue((self.out / "b-47.stl").exists())
        self.assertFalse((self.out / "수동 확인").exists())
        self.assertIn("b-47.stl", seen)
        self.assertTrue(any("다시 해 봅니다" in m for m in self.said))

    def test_waits_until_size_settles(self):
        p = self.drop("b-47.stl", 7.74, [47])
        seen = mill_sort.sweep(self.s, {}, say=self.said.append)
        self.assertTrue(p.exists())                       # 첫 바퀴 — 크기만 적어 둡니다
        seen = mill_sort.sweep(self.s, {"b-47.stl": seen["b-47.stl"] - 1}, say=self.said.append)
        self.assertTrue(p.exists())                       # 크기가 달라졌으면 또 기다립니다
        mill_sort.sweep(self.s, seen, say=self.said.append)
        self.assertFalse(p.exists())

    def test_tilt_tag_on_the_copy_only(self):
        # 15도 기울어 나온 것 — 0도 높이로는 16T, 눕히면 14T
        pts = box_points(8, 8, 9.2, tilt_deg=15)
        flat = float(pts[:, 2].max() - pts[:, 2].min())
        self.drop("e-17.stl", flat, [17], tilt=0)
        write_stl(self.out / "e-17.stl", pts)
        self.run_once()
        # ★ STL 이름은 안 바꿉니다 — constructionInfo 가 그 이름으로 짝을 찾습니다 (2026-12-10).
        #   표시는 옆 메모 파일의 이름에 붙습니다
        folder = self.cam / "쉐이드없음_16T"
        self.assertTrue((folder / "e-17.stl").exists())
        self.assertTrue((folder / "e-17(14T가능_15도).txt").exists())
        self.assertTrue((self.out / "완료" / "e-17.stl").exists())

    def test_construction_info_goes_along(self):
        self.drop("b-47.stl", 7.74, [47])
        self.run_once()
        folder = next(d for d in self.cam.iterdir() if d.is_dir())
        infos = list(folder.glob("*.constructionInfo"))
        self.assertEqual(len(infos), 1)
        src = next((self.cad / "case_b-47").glob("*.constructionInfo"))
        self.assertEqual(infos[0].read_bytes(), src.read_bytes())   # 손대지 않고 그대로
        self.assertTrue((folder / "b-47.stl").exists())

    def test_init_fills_folders_and_keeps_numbers(self):
        import json  # noqa: PLC0415
        f = self.out.parent / "set.json"
        f.write_text(json.dumps({"수축배율": 1.3}), encoding="utf-8")
        mill_sort.write_settings(f, self.out, self.cam / "아직없음", self.cad)
        got = mill_sort.load_settings(f)
        self.assertEqual((got.outbox, got.cad_data, got.scale), (self.out, self.cad, 1.3))
        with self.assertRaises(mill_sort.SettingsError):
            mill_sort.write_settings(f, self.out / "없는폴더", self.cam, self.cad)

    def test_same_info_is_not_written_twice(self):
        # 한 케이스의 STL 둘이 같은 constructionInfo 를 가리킬 때
        from test_mill_sort import write_case  # noqa: PLC0415
        write_case(self.cad, "case_pair", [("p-36.stl", 7.0, [36]), ("p-37.stl", 7.0, [37])], None)
        for n in ("p-36.stl", "p-37.stl"):
            write_stl(self.out / n, box_points(8, 8, 7.0))
        self.run_once()
        folder = next(d for d in self.cam.iterdir() if d.is_dir())
        self.assertEqual(len(list(folder.glob("*.constructionInfo"))), 1)
        self.assertEqual(len(list(folder.glob("*.stl"))), 2)

    def test_dry_run_moves_nothing(self):
        p = self.drop("b-47.stl", 7.74, [47])
        mill_sort.sweep(self.s, {}, say=self.said.append, dry=True, settle=False)
        self.assertTrue(p.exists())
        self.assertEqual(list(self.cam.iterdir()), [])
        self.assertTrue(any("쉐이드없음_12T" in m for m in self.said))

    def test_done_and_manual_folders_are_not_rescanned(self):
        (self.out / "완료").mkdir()
        write_stl(self.out / "완료" / "old.stl", box_points(8, 8, 8))
        self.run_once()
        self.assertTrue((self.out / "완료" / "old.stl").exists())
        self.assertFalse((self.out / "수동 확인").exists())


class SettingsFile(unittest.TestCase):
    def test_first_run_writes_a_template(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "mill_sort.json"
            with self.assertRaises(mill_sort.SettingsError):
                mill_sort.load_settings(path)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["수축배율"], 1.24)
            with self.assertRaises(mill_sort.SettingsError) as e:
                mill_sort.load_settings(path)
            self.assertIn("보내기폴더", str(e.exception))

    def test_values_are_read(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "out").mkdir()
            (d / "cad").mkdir()
            path = d / "mill_sort.json"
            path.write_text(json.dumps({
                "보내기폴더": str(d / "out"), "CAM공유폴더": str(d / "cam"), "CAD-Data": str(d / "cad"),
                "수축배율": 1.22, "여유mm": 0.8, "기울임한도": 15,
            }), encoding="utf-8")
            s = mill_sort.load_settings(path)
            self.assertEqual((s.scale, s.margin, s.tilt_max, s.tilt_over), (1.22, 0.8, 15.0, 45.0))


if __name__ == "__main__":
    unittest.main()
