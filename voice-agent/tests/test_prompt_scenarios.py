"""Pins V02-AC-6: a known scenario (cafe, directions, introductions, in any
case) appends its own role-play text.

Checks only text the scenario itself adds: a phrase unique to each scenario
that the no-scenario prompt lacks, and the absence of the generic
free-form-scenario instruction. No assertion on the base prompt's text.
"""

from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from prompts import build_system_prompt  # noqa: E402

# Phrase unique to each scenario's own role-play text.
_MARKERS = {
    "cafe": "konobara/konobarice",
    "directions": "prolaznika",
    "introductions": "tek upoznaje",
}
_GENERIC = "Igraj ulogu u sljedećem scenariju"


class KnownScenarioTests(unittest.TestCase):
    def test_V02_AC_6_marker_absent_without_scenario(self):
        base = build_system_prompt("B1")
        for name, marker in _MARKERS.items():
            with self.subTest(scenario=name):
                self.assertNotIn(marker, base)

    def test_V02_AC_6_known_scenario_appends_own_text_in_any_case(self):
        base = build_system_prompt("B1")
        for name, marker in _MARKERS.items():
            for variant in (name, name.upper(), name.capitalize(), name.swapcase()):
                with self.subTest(scenario=variant):
                    prompt = build_system_prompt("B1", scenario=variant)
                    self.assertIn(marker, prompt)
                    self.assertNotEqual(prompt, base)
                    self.assertNotIn(_GENERIC, prompt)

    def test_V02_AC_6_each_scenario_adds_only_its_own_text(self):
        for name in _MARKERS:
            prompt = build_system_prompt("A2", scenario=name)
            for other, other_marker in _MARKERS.items():
                if other != name:
                    with self.subTest(scenario=name, other=other):
                        self.assertNotIn(other_marker, prompt)


if __name__ == "__main__":
    unittest.main()
