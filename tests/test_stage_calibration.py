"""Stage-stratified calibration with exactly known cancellation controls."""
from pathlib import Path
import sys
import unittest
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))

class StageCalibrationTests(unittest.TestCase):
    def test_opposing_errors_cancel_only_in_pooled_report(self):
        from audit import stage_calibration
        # Same forecast in both stages; outcomes are 70/30 vs 30/70.
        p = np.tile([.5, .5, 0., 0., 0.], (20, 1))
        raw = {"p": p, "y": np.array([0]*7+[1]*3+[0]*3+[1]*7),
               "stage": np.repeat([0, 2], 10)}
        result = stage_calibration(raw)
        self.assertAlmostEqual(result[0]["pooled_ece"], 0)
        self.assertAlmostEqual(result[0]["stage_weighted_ece"], .2)
        self.assertAlmostEqual(result[0]["cancellation_gap"], .2)
        self.assertEqual([r["stage"] for r in result[0]["stages"]], [0, 2])
        self.assertEqual([r["count"] for r in result[0]["stages"]], [10, 10])
        self.assertAlmostEqual(result[1]["stage_weighted_ece"], .2)
        self.assertEqual(result[4]["stage_weighted_ece"], 0)

    def test_unequal_groups_and_edge_bins(self):
        from audit import stage_calibration
        raw = {"p": np.array([[1,0,0,0,0], [.5,.5,0,0,0], [.5,.5,0,0,0], [.5,.5,0,0,0]]),
               "y": np.array([0, 0, 1, 1]), "stage": np.array([0, 0, 2, 2])}
        result = stage_calibration(raw)
        self.assertAlmostEqual(result[0]["pooled_ece"], .125)
        self.assertAlmostEqual(result[0]["stage_weighted_ece"], .375)
        self.assertEqual(result[0]["stages"][0]["count"], 2)
        raw["stage"] = np.array([0,0,2,3])
        with self.assertRaises(ValueError):
            stage_calibration(raw)
