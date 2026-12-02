"""내보내기 뒤 남는 횟수 — 서버에 알려 모자라면 센터에 종이 울립니다 (2026-12-02)"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from dentbird_web import quota_after  # noqa: E402


class QuotaAfter(unittest.TestCase):
    def test_one_spent(self):
        self.assertEqual(quota_after(10, 1), 9)

    def test_cost_unread_counts_as_one(self):
        self.assertEqual(quota_after(10, None), 9)

    def test_re_export_costs_nothing(self):
        # 이미 내보낸 크라운을 다시 내보내면 차감 0
        self.assertEqual(quota_after(3, 0), 3)

    def test_unlimited_plan_is_unknown(self):
        self.assertIsNone(quota_after(None, 1))

    def test_never_below_zero(self):
        self.assertEqual(quota_after(0, 1), 0)


if __name__ == "__main__":
    unittest.main()
