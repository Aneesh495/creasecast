import sys
import unittest
from fractions import Fraction
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))


class MatchRankDiscriminationTests(unittest.TestCase):
    def test_repeated_match_has_no_extra_match_weight(self):
        from audit import match_rank_discrimination
        p = np.array([[.9,.1,0,0,0], [.3,.7,0,0,0], [.5,.5,0,0,0], [.7,.3,0,0,0]])
        y = np.array([0,0,1,1])
        g = np.array([1,2,3,4])
        base = match_rank_discrimination(dict(p=p,y=y,group=g))
        indices = np.array([0]*10+[1,2,3])
        repeated = match_rank_discrimination(dict(p=p[indices],y=y[indices],group=g[indices]))
        self.assertAlmostEqual(base["classes"][0]["match_weighted_auc"], .5)
        self.assertAlmostEqual(repeated["classes"][0]["match_weighted_auc"], .5)
        self.assertGreater(repeated["classes"][0]["observation_auc"], .8)
        self.assertIsNone(base["classes"][2]["observation_auc"])
        self.assertIsNone(base["classes"][2]["match_weighted_auc"])

    def test_fraction_oracle_and_match_label_validation(self):
        from audit import match_rank_discrimination
        rng = np.random.default_rng(73)
        for _ in range(20):
            g = np.repeat(np.arange(1,7), rng.integers(1,5,6))
            y = (g>=4).astype(int)
            score = rng.integers(0,9,len(g))/8
            p = np.column_stack((score,1-score,np.zeros((len(g),3))))
            out = match_rank_discrimination(dict(p=p,y=y,group=g))["classes"][0]
            weights = [Fraction(1,int(np.sum(g==match))) for match in g]
            total = Fraction(0)
            den = Fraction(0)
            for i in np.flatnonzero(y==0):
                for j in np.flatnonzero(y==1):
                    product=weights[i]*weights[j]
                    den += product
                    total += product * (1 if score[i]>score[j]
                                        else Fraction(1,2) if score[i]==score[j] else 0)
            self.assertAlmostEqual(out["match_weighted_auc"], float(total/den))
        with self.assertRaises(ValueError):
            match_rank_discrimination(dict(p=p,y=y,group=np.ones_like(g)))

    def test_separated_large_fractional_support_stays_bounded(self):
        from audit import match_rank_discrimination
        counts = np.arange(1, 101)
        g = np.repeat(np.arange(1, 101), counts)
        y = (g > 50).astype(int)
        p = np.column_stack((1-y,y,np.zeros((len(g),3))))
        report = match_rank_discrimination(dict(p=p,y=y,group=g))
        self.assertAlmostEqual(report["classes"][0]["match_weighted_auc"], 1.)
        self.assertLessEqual(report["classes"][0]["match_weighted_auc"], 1.)
