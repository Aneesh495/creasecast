from pathlib import Path
import math
import sys
import unittest
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"python"))

class LogFloorTests(unittest.TestCase):
    def test_floor_collapses_rare_probabilities_but_diagnostic_keeps_them(self):
        from audit import log_floor_diagnostic
        def raw(p):
            return {"p":np.array([[p,1-p,0,0,0],[.5,.5,0,0,0]]),
                    "y":np.array([0,0]),"group":np.array([1,2])}
        a=log_floor_diagnostic(raw(1e-16))
        b=log_floor_diagnostic(raw(1e-40))
        self.assertAlmostEqual(a["clipped_match_log_loss"],b["clipped_match_log_loss"])
        self.assertGreater(b["unclipped_match_log_loss"],a["unclipped_match_log_loss"])
        self.assertEqual(a["floored_observations"],1)
        self.assertAlmostEqual(a["unclipped_match_log_loss"],(-math.log(1e-16)-math.log(.5))/2)
        self.assertEqual(log_floor_diagnostic(raw(0))["zero_probability_observations"],1)
        self.assertIsNone(log_floor_diagnostic(raw(0))["unclipped_match_log_loss"])
        self.assertEqual(log_floor_diagnostic(raw(.2))["floored_observations"],0)
