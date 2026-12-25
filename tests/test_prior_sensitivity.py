import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))


class PriorSensitivityTests(unittest.TestCase):
    def test_reversal_under_fixed_class_conditional_error(self):
        from audit import prior_sensitivity
        y = np.array([0, 1])
        groups = np.array([1, 2])
        a = np.array([[.8,.2,0,0,0], [.3,.7,0,0,0]])
        b = np.array([[.6,.4,0,0,0], [.1,.9,0,0,0]])
        result = prior_sensitivity(a, b, y, groups)
        rows = result["classes"][0]["scenarios"]
        self.assertGreater(rows[0]["brier_delta"], 0)
        self.assertLess(rows[-1]["brier_delta"], 0)
        self.assertEqual(result["classes"][2]["scenarios"], [])
        self.assertAlmostEqual(result["classes"][0]["observed_weight"], .5)

    def test_match_balanced_identity_and_missing_rest(self):
        from audit import prior_sensitivity
        y = np.array([0, 0, 1, 1])
        g = np.array([1, 1, 1, 2])
        a = np.array([[.8,.2,0,0,0]]*4)
        b = np.array([[.5,.5,0,0,0]]*4)
        result = prior_sensitivity(a,b,y,g)
        row = ((a-np.eye(5)[y])**2-(b-np.eye(5)[y])**2).sum(axis=1)
        self.assertAlmostEqual(result["observed_brier_delta"], (row[:3].mean()+row[3])/2)
        self.assertAlmostEqual(result["classes"][0]["observed_weight"], 1/3)
        one = prior_sensitivity(a[:2],b[:2],y[:2],g[:2])
        self.assertEqual(one["classes"][0]["scenarios"], [])
        with self.assertRaises(ValueError):
            prior_sensitivity(a,b,y,g[:-1])
