# -*- coding: utf-8 -*-
"""모델 만들기의 순수 규칙 (2026-12-10)"""
import unittest

from model_make import Stop, complete, export_kind, safe_name


class Name(unittest.TestCase):
    def test_keeps_order_no(self):
        self.assertEqual(safe_name("DF-20261210-003"), "DF-20261210-003")

    def test_strips_other_letters(self):
        self.assertEqual(safe_name("  DF 1210 / 홍길동 "), "DF-1210")

    def test_empty_stops(self):
        with self.assertRaises(Stop):
            safe_name("홍길동")


class Kind(unittest.TestCase):
    def test_three_kinds(self):
        self.assertEqual(export_kind("A1_upper-Base_11-27.stl", "A1"), "upper")
        self.assertEqual(export_kind("A1_lower-Base_37-32 (1).stl", "A1"), "lower")
        self.assertEqual(export_kind("A1_25-die (2).stl", "A1"), "die-25")

    def test_other_case_is_not_ours(self):
        self.assertIsNone(export_kind("A10_upper-Base_11-27.stl", "A1"))
        self.assertIsNone(export_kind("A1_upper-Base_11-27.zip", "A1"))
        self.assertIsNone(export_kind("A1_something.stl", "A1"))

    def test_complete_needs_both_jaws_and_a_die(self):
        self.assertTrue(complete({"upper", "lower", "die-25"}))
        self.assertFalse(complete({"upper", "die-25"}))
        self.assertFalse(complete({"upper", "lower"}))

    def test_leftover_closes_only_noted_and_open(self):
        from model_make import leftover
        self.assertEqual(leftover(["a", "gone"], ["mine", "a", "b"]), ["a"])   # 사람이 연 탭은 그대로
        self.assertEqual(leftover([], ["a", "b"]), [])

    def test_leftover_keeps_one_tab_so_the_window_stays(self):
        from model_make import leftover
        self.assertEqual(leftover(["a", "b"], ["a", "b"]), ["a"])

    def test_generation_failure_is_trouble(self):
        from model_make import TROUBLE
        self.assertIn("모델 생성 실패", TROUBLE)


if __name__ == "__main__":
    unittest.main()
