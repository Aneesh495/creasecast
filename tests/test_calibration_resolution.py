from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))


class CalibrationResolutionTests(unittest.TestCase):
    def test_balanced_matches_reveal_hidden_score_error(self):
        from audit import calibration_resolution
        p = np.array([[.21, .79, 0, 0, 0]]*100 + [[.29, .71, 0, 0, 0]]*100)
        raw = {"p": p, "y": np.array([0]*50+[1]*150),
               "group": np.repeat([10, 20], 100)}
        report = calibration_resolution(raw)
        self.assertEqual(report["matches"], 2)
        for label in (0, 1):
            levels = report["classes"][label]["levels"]
            self.assertEqual([r["bins"] for r in levels], [5, 10, 20, 40])
            for r, expected in zip(levels, [0, 0, .29, .29]):
                self.assertAlmostEqual(r["observation_ece"], expected)
                self.assertAlmostEqual(r["match_weighted_ece"], expected)
        self.assertTrue(all(r["match_weighted_ece"] == 0 for r in report["classes"][4]["levels"]))

    def test_unequal_match_support_changes_report(self):
        from audit import calibration_resolution
        raw = {"p": np.tile([.5, .5, 0., 0., 0.], (10, 1)),
               "y": np.array([0]*9+[1]), "group": np.array([1]*9+[2])}
        r = calibration_resolution(raw)["classes"][0]["levels"][0]
        self.assertAlmostEqual(r["observation_ece"], .4)
        self.assertAlmostEqual(r["match_weighted_ece"], 0)
        self.assertEqual(r["occupied_bins"], 1)

    def test_invalid_input(self):
        from audit import calibration_resolution
        for raw in ({"p": np.zeros((1, 5)), "y": [0], "group": [1]},
                    {"p": [[1, 0, 0, 0, 0]], "y": [5], "group": [1]},
                    {"p": [[1, 0, 0, 0, 0]], "y": [0], "group": []}):
            with self.assertRaises(ValueError):
                calibration_resolution(raw)
