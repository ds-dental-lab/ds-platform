"""전용 창이 꺼졌을 때 상태판 말 — 3분 넘어야 센터 알림 말로 바뀝니다 (2026-11-26)"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))


class WindowWord(unittest.TestCase):
    def test_just_off_is_plain(self):
        from dentbird_web import window_word
        self.assertEqual(window_word(1000.0, 1060.0), "꺼짐")

    def test_three_minutes_turns_into_alert_word(self):
        from dentbird_web import window_word
        self.assertTrue(window_word(1000.0, 1180.0).startswith("창 꺼짐"))

    def test_no_start_time_is_plain(self):
        from dentbird_web import window_word
        self.assertEqual(window_word(0.0, 99999.0), "꺼짐")

    def test_word_matches_server_rule(self):
        # 서버(domain/device-health dentbirdClosed)가 보는 머리말과 같아야 합니다
        src = (Path(__file__).parents[2] / "src/server/domain/device-health/index.ts").read_text(encoding="utf-8")
        self.assertIn("startsWith('창 꺼짐')", src)


if __name__ == "__main__":
    unittest.main()
