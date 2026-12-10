# -*- coding: utf-8 -*-
"""모델 자리는 임시치아 자리와 프로필·포트가 달라야 합니다 (2026-12-10)"""
import unittest


class ModelSeat(unittest.TestCase):
    def test_two_seats_do_not_share(self):
        from dentbird_web import seat_paths
        crown, model = seat_paths(""), seat_paths("model")
        self.assertEqual(crown, ("chrome-dentbird", 9333))  # 지금까지의 것은 그대로
        self.assertNotEqual(crown[0], model[0])
        self.assertNotEqual(crown[1], model[1])

    def test_unknown_seat_stops(self):
        from dentbird_web import seat_paths
        with self.assertRaises(SystemExit):
            seat_paths("modle")


if __name__ == "__main__":
    unittest.main()
