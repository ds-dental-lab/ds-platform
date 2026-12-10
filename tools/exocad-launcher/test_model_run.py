# -*- coding: utf-8 -*-
"""모델 만들기 방의 순수 규칙 (2026-12-10)"""
import os
import tempfile
import time
import unittest
from pathlib import Path

from model_run import Halt, case_folder, jaws, out_folder, refuse


def touch(folder: Path, *names: str) -> list[Path]:
    out = []
    for n in names:
        p = folder / n
        p.write_bytes(b"x")
        out.append(p)
    return out


class Jaws(unittest.TestCase):
    def test_upper_tooth_and_ply_twin(self):
        with tempfile.TemporaryDirectory() as t:
            f = Path(t)
            touch(f, "a-maxillary.ply", "a-mandibular.ply")
            stl = touch(f, "a-maxillary.stl", "a-mandibular.stl")
            up, low = jaws(stl, [25])
            self.assertEqual((up.name, low.name), ("a-maxillary.ply", "a-mandibular.ply"))

    def test_lower_tooth_with_role_names(self):
        with tempfile.TemporaryDirectory() as t:
            got = touch(Path(t), "PreparationScan.stl", "AntagonistScan.stl")
            up, low = jaws(got, [36])
            self.assertEqual((up.name, low.name), ("AntagonistScan.stl", "PreparationScan.stl"))

    def test_pre_preparation_scan_is_not_the_prep(self):
        """깎기 전 스캔(PrePreparationScan)이 같이 와도 작업치는 하나입니다 (2026-12-10 첫 실전에서 멈춤)"""
        from design_scans import candidates
        with tempfile.TemporaryDirectory() as t:
            touch(Path(t), "PreparationScan.stl", "PrePreparationScan.stl", "AntagonistScan.stl")
            up, low = jaws(candidates(Path(t)), [33])
            self.assertEqual((up.name, low.name), ("AntagonistScan.stl", "PreparationScan.stl"))

    def test_missing_jaw_halts(self):
        with tempfile.TemporaryDirectory() as t:
            with self.assertRaises(Halt):
                jaws(touch(Path(t), "a-maxillary.stl"), [25])
        with self.assertRaises(Halt):
            jaws([], [])


class Refuse(unittest.TestCase):
    def test_implant_is_refused(self):
        self.assertIsNone(refuse([{"number": 25, "type": "crown"}, {"number": 26, "type": "pontic"}]))
        self.assertIn("임플란트", refuse([{"number": 25, "type": "crown"}, {"number": 36, "type": "implant"}]))


class Folder(unittest.TestCase):
    def test_newest_case_folder_of_that_name_only(self):
        with tempfile.TemporaryDirectory() as t:
            cad = Path(t)
            for i, n in enumerate(["2026-12-01_AB", "2026-12-09_AB_2", "2026-12-08_ABC", "2026-12-07_AB_x"]):
                (cad / n).mkdir()
                os.utime(cad / n, (time.time() + i, time.time() + i))
            os.utime(cad / "2026-12-09_AB_2", (time.time() + 50, time.time() + 50))
            self.assertEqual(case_folder(cad, "AB").name, "2026-12-09_AB_2")
            self.assertIsNone(case_folder(cad, "ZZ"))
            self.assertEqual(out_folder(cad, "AB", "DF-1", Path("D:/doc")), cad / "2026-12-09_AB_2" / "모델")
            self.assertEqual(out_folder(cad, "ZZ", "DF-1", Path("D:/doc")), Path("D:/doc") / "DenFlow 모델" / "DF-1")
            self.assertEqual(out_folder(None, "AB", "DF-1", Path("D:/doc")), Path("D:/doc") / "DenFlow 모델" / "DF-1")


if __name__ == "__main__":
    unittest.main()
