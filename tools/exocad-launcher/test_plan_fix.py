"""덴트버드가 주문에 없는 치아를 잡았을 때 — 빼고 맞추는 규칙 (2026-12-02)

운영에서 네 건이 이 때문에 포기됐습니다: 주문 47 인데 '브릿지 46-47'(제일치과 3건), 주문 35 인데 크라운 25·35(래미안 1건).
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from dentbird_macro import Stop, arch_span, plan_fix, plan_matches, plan_words, planned_teeth, unknown_lines  # noqa: E402

CROWN = "natural-full-crown"
NL = chr(10)


class Fix(unittest.TestCase):
    def test_pontic_next_to_ordered_crown_becomes_missing(self):
        # 제일치과 — 46 빈자리를 폰틱으로 잡아 47 과 묶음
        plan = {45: "natural", 46: "pontic", 47: CROWN}
        self.assertEqual(plan_fix(plan, [47], []), [(46, "missing")])

    def test_extra_crown_becomes_natural(self):
        # 래미안 — 25 도 크라운으로 잡음
        plan = {24: "natural", 25: CROWN, 35: CROWN, 36: "natural"}
        self.assertEqual(plan_fix(plan, [35], []), [(25, "natural")])

    def test_ordered_tooth_not_a_crown_stops(self):
        # 35 를 주문했는데 25 만 잡힘 — 치식을 잘못 적었을 수 있어 기계가 안 맞춥니다
        with self.assertRaises(Stop) as e:
            plan_fix({25: CROWN, 35: "natural"}, [35], [])
        self.assertIn("[35]", str(e.exception))
        self.assertIn("크라운 25", str(e.exception))

    def test_ordered_tooth_missing_from_screen_stops(self):
        with self.assertRaises(Stop):
            plan_fix({46: "pontic"}, [47], [])

    def test_ordered_pontic_is_left_alone(self):
        # 주문이 45-(46)-47 브릿지 — 46 폰틱은 주문의 것이라 안 뺍니다. 48 폰틱만 뺍니다
        plan = {45: CROWN, 46: "pontic", 47: CROWN, 48: "pontic"}
        self.assertEqual(plan_fix(plan, [45, 47], [46]), [(48, "missing")])

    def test_nothing_to_do_when_same(self):
        self.assertEqual(plan_fix({36: CROWN, 35: "natural", 37: "missing"}, [36], []), [])

    def test_implant_and_partial_count_as_crowns(self):
        plan = {16: "implant-full-crown", 26: "partial-crown"}
        self.assertEqual(plan_fix(plan, [16], []), [(26, "natural")])


class Matches(unittest.TestCase):
    def test_exact_after_fix(self):
        self.assertTrue(plan_matches({46: "missing", 47: CROWN, 45: "natural"}, [47], []))

    def test_leftover_crown_fails(self):
        self.assertFalse(plan_matches({25: CROWN, 35: CROWN}, [35], []))

    def test_leftover_pontic_fails(self):
        self.assertFalse(plan_matches({46: "pontic", 47: CROWN}, [47], []))

    def test_ordered_pontic_passes(self):
        self.assertTrue(plan_matches({45: CROWN, 46: "pontic", 47: CROWN}, [45, 47], [46]))

    def test_ordered_pontic_not_yet_marked_passes(self):
        # 폰틱은 뒤의 mark_pontics 가 찍습니다 — 아직 결손치여도 통과
        self.assertTrue(plan_matches({45: CROWN, 46: "missing", 47: CROWN}, [45, 47], [46]))


class Words(unittest.TestCase):
    def test_only_restorations_listed(self):
        self.assertEqual(plan_words({45: "natural", 46: "pontic", 47: CROWN}), "폰틱 46 · 크라운 47")
        self.assertEqual(plan_words({45: "natural"}), "보철 없음")


class Planned(unittest.TestCase):
    """보철로 적힌 이만 봅니다 — 관계없는 자연치는 누르지 않습니다 (사용자 2026-12-02)"""

    def test_bridge_line_gives_only_its_teeth(self):
        # 제일치과 — "브릿지 46-47" 한 줄. 46·47 만 눌러 읽습니다 (13·14·15 는 안 누름)
        setter = NL.join(["디자인 파라미터", "브릿지 46-47", "프리셋 - 3D 프린팅"])
        self.assertEqual(planned_teeth(setter), ([], [], [46, 47]))

    def test_crown_lines(self):
        setter = NL.join(["디자인 파라미터", "크라운 25", "프리셋", "크라운 35", "프리셋"])
        self.assertEqual(planned_teeth(setter), ([25, 35], [], []))

    def test_half_bridge_left_after_fix(self):
        self.assertEqual(planned_teeth("브릿지 47-47")[2], [47])

    def test_bridge_across_midline(self):
        self.assertEqual(arch_span(12, 22), [12, 11, 21, 22])
        self.assertEqual(arch_span(33, 43), [43, 42, 41, 31, 32, 33])

    def test_span_never_mixes_jaws(self):
        self.assertEqual(arch_span(16, 46), [])


class Unknown(unittest.TestCase):
    """낱말로 못 읽은 보철 줄 — 프리셋 칸 수와 알아본 줄 수를 견줍니다 (2026-12-02)"""

    def test_single_crown(self):
        self.assertEqual(unknown_lines(NL.join(["디자인 파라미터", "크라운 35", "Preset - 3D Printing"]), 1), 0)

    def test_two_crowns(self):
        setter = NL.join(["디자인 파라미터", "크라운 25", "Preset - 3D Printing", "크라운 35", "Preset - 3D Printing"])
        self.assertEqual(unknown_lines(setter, 2), 0)

    def test_bridge_line_counts_once_even_with_inner_lines(self):
        setter = NL.join(["디자인 파라미터", "브릿지 45-47", "Preset - 3D Printing", "└ 크라운 45", "└ 폰틱 46", "└ 크라운 47"])
        self.assertEqual(unknown_lines(setter, 1), 0)

    def test_lone_pontic_has_no_preset(self):
        setter = NL.join(["디자인 파라미터", "크라운 24", "Preset - 3D Printing", "폰틱 36"])
        self.assertEqual(unknown_lines(setter, 1), 0)

    def test_line_in_words_we_do_not_know_is_caught(self):
        # 주문에 없는 26 을 다른 낱말로 잡음 — 글로는 안 읽히지만 프리셋 칸이 하나 더 있습니다
        setter = NL.join(["디자인 파라미터", "크라운 35", "Preset - 3D Printing", "인레이 26", "Preset - 3D Printing"])
        self.assertEqual(unknown_lines(setter, 2), 1)


if __name__ == "__main__":
    unittest.main()
