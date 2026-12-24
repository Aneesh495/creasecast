"""Independent match-level overlap, chronology and outcome controls."""

import datetime as dt
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))


def data(groups, date, labels=None):
    g = np.asarray(groups)
    return {"group": g, "date": np.full(len(g), dt.date.fromisoformat(date).toordinal()),
            "y": np.asarray(labels if labels is not None else [0] * len(g))}


class PartitionIntegrityTests(unittest.TestCase):
    def test_random_window_split_contaminates_matches_group_split_does_not(self):
        from partition_integrity import audit_partitions

        rng = np.random.default_rng(20261224)
        groups = np.repeat(np.arange(1, 37), 24)
        outcomes = rng.integers(0, 2, 36)[groups - 1]
        order = rng.permutation(len(groups))
        fit, held = order[:648], order[648:]
        contaminated = audit_partitions({
            ("ODI", "train"): data(groups[fit], "2021-01-01", outcomes[fit]),
            ("ODI", "test"): data(groups[held], "2024-01-01", outcomes[held]),
        }, "2022-01-01", "2024-01-01")
        self.assertFalse(contaminated["passed"])
        self.assertEqual(contaminated["overlap_groups"], list(range(1, 37)))
        self.assertEqual(contaminated["affected_test_rows"], 216)
        clean = audit_partitions({
            ("ODI", "train"): data(groups[:648], "2021-01-01", outcomes[:648]),
            ("ODI", "test"): data(groups[648:], "2024-01-01", outcomes[648:]),
        }, "2022-01-01", "2024-01-01")
        self.assertTrue(clean["passed"])
        self.assertEqual(clean["overlap_groups"], [])
        self.assertEqual(clean["affected_test_rows"], 0)

    def test_cross_format_identity_and_conflicting_label_are_visible(self):
        from partition_integrity import audit_partitions

        report = audit_partitions({
            ("ODI", "train"): data([9, 9, 10], "2021-12-31", [0, 1, 0]),
            ("T20I", "train"): data([9, 11], "2021-12-31"),
            ("ODI", "calibration"): data([12], "2024-01-01"),
            ("ODI", "test"): data([13], "2024-01-01"),
        }, "2022-01-01", "2024-01-01")
        self.assertFalse(report["passed"])
        self.assertEqual(report["overlap_groups"], [9])
        self.assertEqual(report["inconsistent_outcomes"], [9])
        self.assertEqual(report["wrong_date_rows"], 1)

    def test_group_date_must_consistently_represent_the_match_start(self):
        from partition_integrity import audit_partitions

        same = data([1, 1], "2024-01-01")
        same["date"][1] += 1
        report = audit_partitions({("Test", "test"): same}, "2022-01-01", "2024-01-01")
        self.assertFalse(report["passed"])
        self.assertEqual(report["inconsistent_dates"], [1])

    def test_malformed_vectors_rejected(self):
        from partition_integrity import audit_partitions

        for bad in ({"group": [1], "date": [1, 2], "y": [0]},
                    {"group": [1.2], "date": [1], "y": [0]},
                    {"group": [1], "date": [1], "y": [5]},
                    {"group": [0], "date": [1], "y": [0]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_partitions({("ODI", "test"): bad}, "2022-01-01", "2024-01-01")

    def test_training_preflight_rejects_overlap_before_creating_a_campaign(self):
        import train

        with TemporaryDirectory() as temp:
            build = Path(temp)
            corpus = build / "corpus"
            corpus.mkdir()
            (corpus / "manifest.json").write_text("{}")
            i = 1
            for fmt in ("Test", "ODI", "T20I"):
                for split, day in (("train", "2021-01-01"), ("calibration", "2022-01-01"),
                                   ("test", "2024-01-01")):
                    np.savez_compressed(corpus / f"{fmt}-{split}.npz", **data([i], day))
                    i += 1
            np.savez_compressed(corpus / "Test-test.npz", **data([1], "2024-01-01"))
            with patch.object(train, "BUILD", build), patch.object(
                    sys, "argv", ["train.py", "--campaign", "leaked"]):
                with self.assertRaisesRegex(ValueError, "partition integrity"):
                    train.main()
            self.assertFalse((build / "training" / "leaked").exists())

    def test_cli_reads_real_npz_partitions_and_returns_denial(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            i = 1
            for fmt in ("Test", "ODI", "T20I"):
                for split, date in (("train", "2021-01-01"), ("calibration", "2022-01-01"),
                                    ("test", "2024-01-01")):
                    np.savez_compressed(folder / f"{fmt}-{split}.npz", **data([i, i], date))
                    i += 1
            command = [sys.executable, "python/partition_integrity.py", "--corpus", str(folder)]
            good = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=15)
            self.assertEqual(good.returncode, 0, good.stderr)
            self.assertTrue(json.loads(good.stdout)["passed"])
            np.savez_compressed(folder / "Test-test.npz", **data([1, 1], "2024-01-01"))
            bad = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=15)
            self.assertEqual(bad.returncode, 3, bad.stderr)
            report = json.loads(bad.stdout)
            self.assertEqual(report["overlap_groups"], [1])
            self.assertEqual(report["affected_test_rows"], 2)
