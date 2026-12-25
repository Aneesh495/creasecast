import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))


class PairedMatchInfluenceTests(unittest.TestCase):
    def test_direct_paired_deletions_and_practical_threshold(self):
        from audit import paired_match_influence
        rng = np.random.default_rng(835)
        for _ in range(30):
            candidate = dict(enumerate(rng.random(9).tolist()))
            baseline = dict(enumerate(rng.random(9).tolist()))
            result = paired_match_influence(candidate, baseline, .02)
            delta = math.fsum(candidate[k] - baseline[k] for k in candidate)/len(candidate)
            self.assertAlmostEqual(result["observed_delta"], delta)
            for row in result["without_match"]:
                k = row["match"]
                direct = math.fsum(candidate[j]-baseline[j] for j in candidate if j != k)/(len(candidate)-1)
                self.assertAlmostEqual(row["delta"], direct)
                self.assertEqual(row["meets_practical_margin"], direct <= -.02)

    def test_one_outlying_match_can_reverse_conclusion(self):
        from audit import paired_match_influence
        candidate = {1: .1, 2: .6, 3: .6}
        baseline = {1: .9, 2: .5, 3: .5}
        result = paired_match_influence(candidate, baseline, .05)
        self.assertTrue(result["direction_changes"])
        self.assertFalse(result["all_deletions_meet_margin"])
        self.assertAlmostEqual(result["max_delta"], .1)
        one = paired_match_influence({1: .1}, {1: .2}, .05)
        self.assertIsNone(one["direction_changes"])
        self.assertIsNone(one["max_delta"])
        for invalid in ({2: .2}, {1: float("nan")}):
            with self.assertRaises(ValueError):
                paired_match_influence({1: .1}, invalid, .05)
