"""치과가 상호를 바꾸면 에이전트 창의 이름도 따라 바뀝니다 (2026-12-03)"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from scan_agent import renamed_clinic  # noqa: E402


class Renamed(unittest.TestCase):
    def test_new_name_is_taken(self):
        self.assertEqual(renamed_clinic("치ㅣ", "테스트치과"), "테스트치과")

    def test_same_name_changes_nothing(self):
        self.assertIsNone(renamed_clinic("테스트치과", "테스트치과"))
        self.assertIsNone(renamed_clinic("테스트치과", " 테스트치과 "))

    def test_no_answer_keeps_saved_name(self):
        # 서버가 이름을 못 알려 준 것이지 이름이 없어진 것이 아닙니다
        self.assertIsNone(renamed_clinic("테스트치과", None))
        self.assertIsNone(renamed_clinic("테스트치과", ""))
        self.assertIsNone(renamed_clinic("테스트치과", 123))

    def test_first_time_fills_empty(self):
        self.assertEqual(renamed_clinic("", "행복치과"), "행복치과")
        self.assertEqual(renamed_clinic(None, "행복치과"), "행복치과")


if __name__ == "__main__":
    unittest.main()
