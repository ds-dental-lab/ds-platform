"""exocad 옆 치과 메모 창 — 무엇을 어떤 순서로 적는가 (2026-12-02). 창은 안 띄우고 글만 봅니다"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import clinic_memo  # noqa: E402

ORDER = {
    "orderNo": "ORD-261202-009",
    "patientName": "홍길동",
    "teeth": [{"number": 36}, {"number": 35}],
    "clinicName": "행복치과",
    "products": [{"teeth": "35", "name": "Zir-Cr"}, {"teeth": "36", "name": "Abut+Zir(SCRP)"}],
    "memo": {
        "clinicName": "행복치과",
        "numbers": [{"label": "자연치", "value": "0.04"}, {"label": "맞결", "value": "-0.05"}],
        "hook": True,
        "implantNote": "스크류 홀 넓게",
        "note": "컨택 타이트하게",
        "orderNote": "교합 살짝 낮게 부탁드립니다",
        "changedOn": "2026-12-01",
    },
}


class MemoOf(unittest.TestCase):
    def test_head_and_memo(self):
        m = clinic_memo.memo_of(ORDER)
        self.assertEqual(m["clinicName"], "행복치과")
        self.assertEqual(clinic_memo.head_line(m), "홍길동 · 36, 35 · ORD-261202-009")

    def test_nothing_to_show_is_none(self):
        # 서버가 보여 줄 것이 없다고 하면(memo null) 창을 안 띄웁니다
        self.assertIsNone(clinic_memo.memo_of({**ORDER, "memo": None, "products": []}))

    def test_products_alone_still_show(self):
        # ★ 적어 둔 메모가 없는 치과의 주문에도 제품은 봅니다 (2026-12-08 — SCRP 인지 세멘인지)
        m = clinic_memo.memo_of({**ORDER, "memo": None})
        self.assertEqual(m["clinicName"], "행복치과")
        self.assertEqual(clinic_memo.sections(m), [("product", "35", "Zir-Cr"), ("product", "36", "Abut+Zir(SCRP)")])

    def test_old_server_without_products(self):
        # 옛 서버는 products 를 안 보냅니다 — 전처럼 메모만 뜹니다
        old = {k: v for k, v in ORDER.items() if k not in ("products", "clinicName")}
        m = clinic_memo.memo_of(old)
        self.assertEqual(m["clinicName"], "행복치과")
        self.assertNotIn("product", [k for k, _, _ in clinic_memo.sections(m)])

    def test_read_failure_is_shown_not_hidden(self):
        # ★ 못 읽은 것을 '적어 둔 것이 없다' 로 보이게 하지 않습니다
        m = clinic_memo.memo_of({**ORDER, "memo": None, "memoError": True})
        self.assertIn("읽지 못했습니다", m["error"])
        # ★ 메모를 못 읽어도 제품은 적습니다
        self.assertEqual([k for k, _, _ in clinic_memo.sections(m)], ["product", "product", "alert"])


class ProductTone(unittest.TestCase):
    def test_scrp_and_cementation_differ(self):
        self.assertEqual(clinic_memo.product_tone("Abut+Zir(SCRP)"), "scrp")
        self.assertEqual(clinic_memo.product_tone("Abut + Zir(Cementation)"), "cem")

    def test_others_have_no_tone(self):
        self.assertEqual(clinic_memo.product_tone("Zir-Cr"), "")
        self.assertEqual(clinic_memo.product_tone("implant/abut_x"), "")


class Sections(unittest.TestCase):
    def test_order(self):
        kinds = [(k, label) for k, label, _ in clinic_memo.sections(clinic_memo.memo_of(ORDER))]
        self.assertEqual(kinds, [
            ("product", "35"),         # 이 주문의 제품이 맨 위 (2026-12-08)
            ("product", "36"),
            ("alert", ""),             # 내면값이 바뀌었습니다
            ("order", "이 주문의 메모"),  # 이번에만 해당하는 것이 맨 위
            ("pair", "자연치"),
            ("pair", "맞결"),
            ("pair", "훅"),
            ("note", "임플란트"),
            ("note", "치과 메모"),       # 늘 같은 것은 아래
        ])

    def test_changed_date_in_words(self):
        first = [s for s in clinic_memo.sections(clinic_memo.memo_of(ORDER)) if s[0] == "alert"][0]
        self.assertEqual(first[2], "12월 1일에 내면값이 바뀌었습니다")

    def test_empty_parts_are_left_out(self):
        memo = {"clinicName": "가", "numbers": [], "hook": False, "implantNote": None, "note": "메모만", "orderNote": None, "changedOn": None}
        self.assertEqual(clinic_memo.sections(memo), [("note", "치과 메모", "메모만")])


class CaseOfTitle(unittest.TestCase):
    """exocad 를 여러 개 켰을 때 — 앞에 온 창의 제목으로 케이스를 가립니다 (2026-12-08)"""

    def test_cad_title(self):
        t = "홍길동, 2026-12-08_홍길동 - exocad DentalCAD 3.2 Elefsina 9036 [DentalCAD-Version 3.2 Engine build 9036]"
        self.assertEqual(clinic_memo.case_of_title(t), "2026-12-08_홍길동")

    def test_comma_in_patient_name(self):
        t = "홍, 길동, 2026-12-08_홍_길동 - exocad DentalCAD 3.2"
        self.assertEqual(clinic_memo.case_of_title(t), "2026-12-08_홍_길동")

    def test_other_windows_are_none(self):
        # 목록·대화상자·브라우저 — 보던 메모를 그대로 둡니다
        self.assertIsNone(clinic_memo.case_of_title("exocad DentalDB 3.2 Elefsina 9036 [Version 3.2]"))
        self.assertIsNone(clinic_memo.case_of_title("저장"))
        self.assertIsNone(clinic_memo.case_of_title(""))


class RememberCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["DENFLOW_MEMO_DIR"] = self.dir.name

    def tearDown(self):
        os.environ.pop("DENFLOW_MEMO_DIR", None)
        self.dir.cleanup()

    def test_each_case_keeps_its_own_memo(self):
        other = {**ORDER, "patientName": "김철수", "orderNo": "ORD-261208-001",
                 "products": [{"teeth": "46", "name": "Abut + Zir(Cementation)"}]}
        self.assertTrue(clinic_memo.remember_case(ORDER, "2026-12-08_홍길동"))
        self.assertTrue(clinic_memo.remember_case(other, "2026-12-08_김철수"))
        a = json.loads(clinic_memo.case_path("2026-12-08_홍길동").read_text(encoding="utf-8"))
        b = json.loads(clinic_memo.case_path("2026-12-08_김철수").read_text(encoding="utf-8"))
        self.assertEqual((a["patient"], b["patient"]), ("홍길동", "김철수"))
        self.assertEqual(b["products"][0]["name"], "Abut + Zir(Cementation)")

    def test_nothing_to_show_removes_stale_memo(self):
        # ★ 같은 폴더로 다시 보냈는데 이번에는 적을 것이 없으면, 옛 메모가 남아 뜨면 안 됩니다
        clinic_memo.remember_case(ORDER, "2026-12-08_홍길동")
        self.assertFalse(clinic_memo.remember_case({**ORDER, "memo": None, "products": []}, "2026-12-08_홍길동"))
        self.assertFalse(clinic_memo.case_path("2026-12-08_홍길동").exists())

    def test_old_cases_are_forgotten(self):
        clinic_memo.remember_case(ORDER, "2026-11-01_옛날")
        clinic_memo.remember_case(ORDER, "2026-12-08_오늘")
        old = clinic_memo.case_path("2026-11-01_옛날")
        long_ago = old.stat().st_mtime - (clinic_memo.CASE_KEEP_DAYS + 1) * 86400
        os.utime(old, (long_ago, long_ago))
        self.assertEqual(clinic_memo.forget_old_cases(), 1)
        self.assertFalse(old.exists())
        self.assertTrue(clinic_memo.case_path("2026-12-08_오늘").exists())


class Place(unittest.TestCase):
    def test_off_screen_place_comes_back(self):
        # 모니터를 빼서 기억한 자리가 화면 밖이 됐을 때
        self.assertEqual(clinic_memo.clamp_place(3000, 200, 300, 400, 1920, 1080), (1620, 200))
        self.assertEqual(clinic_memo.clamp_place(-50, -20, 300, 400, 1920, 1080), (0, 0))

    def test_in_screen_place_is_kept(self):
        self.assertEqual(clinic_memo.clamp_place(100, 150, 300, 400, 1920, 1080), (100, 150))


class WriteMemo(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["DENFLOW_MEMO_DIR"] = self.dir.name

    def tearDown(self):
        os.environ.pop("DENFLOW_MEMO_DIR", None)
        self.dir.cleanup()

    def test_writes_file(self):
        self.assertTrue(clinic_memo.write_memo(ORDER))
        saved = json.loads(clinic_memo.memo_path().read_text(encoding="utf-8"))
        self.assertEqual(saved["clinicName"], "행복치과")
        self.assertEqual(saved["note"], "컨택 타이트하게")

    def test_nothing_to_show_removes_old_memo(self):
        # ★ 앞 주문의 메모가 남아 다음 치과 작업에 보이면 안 됩니다
        clinic_memo.write_memo(ORDER)
        self.assertFalse(clinic_memo.write_memo({**ORDER, "memo": None, "products": []}))
        self.assertFalse(clinic_memo.memo_path().exists())


class FoldKey(unittest.TestCase):
    """Q 로 접고 펴기 (사용자 2026-12-02)"""

    def test_fires_once_on_press_in_exocad(self):
        self.assertTrue(clinic_memo.fold_pressed(False, True, False, "DentalCADApp.exe"))
        self.assertTrue(clinic_memo.fold_pressed(False, True, False, "dentaldb.exe"))

    def test_holding_does_not_repeat(self):
        # 누르고 있는 동안 접혔다 펴졌다 하지 않습니다
        self.assertFalse(clinic_memo.fold_pressed(True, True, False, "DentalCADApp.exe"))

    def test_not_while_typing_elsewhere(self):
        # ★ 브라우저·메모장에서 q 를 칠 때는 듣지 않습니다
        self.assertFalse(clinic_memo.fold_pressed(False, True, False, "chrome.exe"))
        self.assertFalse(clinic_memo.fold_pressed(False, True, False, ""))

    def test_not_with_ctrl_alt_win(self):
        self.assertFalse(clinic_memo.fold_pressed(False, True, True, "DentalCADApp.exe"))

    def test_release_does_nothing(self):
        self.assertFalse(clinic_memo.fold_pressed(True, False, False, "DentalCADApp.exe"))


if __name__ == "__main__":
    unittest.main()
