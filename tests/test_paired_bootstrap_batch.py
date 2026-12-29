import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))
from audit import bootstrap


class PairedBootstrapBatchTests(unittest.TestCase):
    def test_fixed_seed_batch_matches_literal_protocol(self):
        for size, count in ((1, 1), (3, 513), (17, 1001), (400, 2000), (1024, 303), (1025, 33)):
            with self.subTest(size=size, count=count):
                rng = np.random.default_rng(15)
                candidate = dict(enumerate(rng.uniform(0, 2, size)))
                baseline = dict(enumerate(rng.uniform(0, 2, size)))
                delta = np.array([candidate[i] - baseline[i] for i in range(size)])
                chooser = np.random.default_rng(1163)
                literal = np.array([delta[chooser.integers(0, size, size)].mean() for _ in range(count)])
                expected = (float(delta.mean()), *map(float, np.percentile(literal, [2.5, 97.5])))
                self.assertEqual(bootstrap(candidate, baseline, count), expected)

    def test_small_match_campaign_uses_bounded_draw_blocks(self):
        # Measure actual random generator calls, not flaky wall-clock time.
        actual_factory = np.random.default_rng
        calls = []
        class Recorder:
            def __init__(self, seed):
                self.rng = actual_factory(seed)
            def integers(self, low, high, size):
                calls.append(size)
                return self.rng.integers(low, high, size)
        a = {i: i / 400 for i in range(400)}
        b = {i: .5 for i in range(400)}
        with patch("audit.np.random.default_rng", Recorder):
            bootstrap(a, b, 2000)
        self.assertLessEqual(len(calls), 8)
        self.assertTrue(all(np.prod(shape) <= 262144 for shape in calls))
        self.assertEqual(sum(np.prod(shape) for shape in calls), 400 * 2000)
