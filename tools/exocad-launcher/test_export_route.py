"""크라운 파일 이름의 주문번호로 늦은 파일을 가립니다 (2026-11-30)"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import export_tag  # noqa: E402

TAG_B = {"orderId": "uuid-b", "orderNo": "ORD-261130-002", "teeth": [36], "at": 0}


class Route(unittest.TestCase):
    def test_late_file_of_other_order_is_not_sent(self):
        # A 의 늦은 크라운이 B 이름표 뒤에 떨어짐 — 치식이 같아도 안 보냄
        how, body = export_tag.route("ORD-261130-001__Raw Preparation scan_36-36-crown.stl", TAG_B, [36])
        self.assertEqual(how, "skip")
        self.assertIn("ORD-261130-001", body["why"])

    def test_own_file_goes_to_tag_order(self):
        how, body = export_tag.route("ORD-261130-002__Raw Preparation scan_36-36-crown.stl", TAG_B, [36])
        self.assertEqual((how, body), ("send", {"teeth": [36], "orderNo": "ORD-261130-002", "orderId": "uuid-b"}))

    def test_numbered_file_without_tag_goes_only_to_that_order(self):
        how, body = export_tag.route("ORD-261130-001__x_36-36-crown.stl", None, [36])
        self.assertEqual((how, body), ("send", {"teeth": [36], "orderNo": "ORD-261130-001"}))

    def test_name_without_number_keeps_old_way(self):
        how, body = export_tag.route("Raw Preparation scan_36-36-crown.stl", TAG_B, [36])
        self.assertEqual((how, body), ("send", {"teeth": [36], "orderId": "uuid-b"}))

    def test_old_tag_without_order_no(self):
        old = {"orderId": "uuid-a", "teeth": [36], "at": 0}
        how, body = export_tag.route("ORD-261130-001__x_36-36-crown.stl", old, [36])
        self.assertEqual((how, body), ("send", {"teeth": [36], "orderNo": "ORD-261130-001"}))

    def test_number_does_not_disturb_teeth_from_name(self):
        from dentbird_case import _NAME_TEETH
        m = _NAME_TEETH.search(Path("ORD-261130-001__Raw Preparation scan_36-36-crown.stl").stem)
        self.assertEqual((m.group(1), m.group(2)), ("36", "36"))


class Named(unittest.TestCase):
    def test_copy_keeps_original_and_role_words(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / "Raw Preparation scan (3).stl"
            src.write_bytes(b"solid x")
            out = export_tag.named("ORD-261130-001", src, Path(d) / "_named")
            self.assertTrue(src.is_file())
            self.assertEqual(out.name, "ORD-261130-001__Raw Preparation scan (3).stl")
            self.assertEqual(out.read_bytes(), b"solid x")
            self.assertIn("preparation", out.stem.lower())


if __name__ == "__main__":
    unittest.main()
