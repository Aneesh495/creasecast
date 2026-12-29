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

    def test_float32_neighbors_do_not_merge_across_grid_edges(self):
        from audit import calibration_resolution, stage_calibration
        below = np.float32(.7)
        above = np.nextafter(below, np.float32(1))
        self.assertLess(float(below), .7)
        self.assertGreater(float(above), .7)
        p = np.array([[below, 1-float(below), 0, 0, 0],
                      [above, 1-float(above), 0, 0, 0]], dtype=np.float32)
        raw = {"p": p, "y": np.array([0,1]), "group": np.array([1,2]),
               "stage": np.array([0,0])}
        expected = (1-float(below)+float(above))/2
        result = calibration_resolution(raw)["classes"][0]["levels"]
        self.assertAlmostEqual(result[0]["observation_ece"], abs(1-float(below)-float(above))/2)
        for level in result[1:]:
            self.assertEqual(level["occupied_bins"], 2)
            self.assertAlmostEqual(level["observation_ece"], expected, places=12)
            self.assertAlmostEqual(level["match_weighted_ece"], expected, places=12)
        self.assertAlmostEqual(stage_calibration(raw)[0]["pooled_ece"], expected, places=12)

    def test_invalid_input(self):
        from audit import calibration_resolution
        for raw in ({"p": np.zeros((1, 5)), "y": [0], "group": [1]},
                    {"p": [[1, 0, 0, 0, 0]], "y": [5], "group": [1]},
                    {"p": [[1, 0, 0, 0, 0]], "y": [0], "group": []}):
            with self.assertRaises(ValueError):
                calibration_resolution(raw)
