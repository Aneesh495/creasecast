"""Freeze legal prefixes from bounded Cricsheet ZIP streams."""

import argparse
import datetime as dt
import heapq
import json
import re
from collections import Counter, defaultdict, deque
from zipfile import ZipFile

import numpy as np

from io_contract import BUILD, LOCAL, ROOT, budget, digest, read_json, write_json

FORMATS = {"Test": "Test", "ODI": "ODI", "T20": "T20I"}
LIMITS = {"Test": 2700, "ODI": 300, "T20I": 120}
FEATURES = [
    "inn", "batting_b", "runs", "wickets", "used", "left", "target_known",
    "needed", "rate", "required_rate", "lead", "elapsed", "recent_runs", "recent_wickets",
    "rating_gap", "batting_prior", "bowling_prior", "venue_prior", "observed_roles",
]
OFF_BALL = {"retired hurt", "retired out", "timed out"}
ARCHIVE_ENTRY = re.compile(r"^\d+\.json$")


def result(info):
    outcome = info["outcome"]
    winner = outcome.get("winner") or outcome.get("eliminator") or outcome.get("bowl_out")
    if winner in info["teams"]:
        return info["teams"].index(winner)
    return {"draw": 2, "tie": 3, "no result": 4}.get(outcome.get("result"))


def available_archives():
    sources = read_json(ROOT / "references/sources.json")["archives"]
    ordered = []
    for name, meta in sources.items():
        path = LOCAL / f"{name}.zip"
        if digest(path) != meta["sha256"]:
            raise ValueError(f"Invalid archive fingerprint: {path}")
        archive = ZipFile(path)
        for entry in archive.infolist():
            if not ARCHIVE_ENTRY.fullmatch(entry.filename):
                continue
            if entry.file_size > 2_000_000:
                raise ValueError(f"Oversize Cricsheet member: {entry.filename}")
            identity = int(entry.filename[:-5])
            ordered.append((archive, entry, identity))
    return ordered


class History:
    def __init__(self):
        self.ratings = {}
        self.batting = defaultdict(lambda: [0, 0])
        self.bowling = defaultdict(lambda: [0, 0])
        self.venues = defaultdict(lambda: [0, 0])
        self.pending = []

    def rating(self, fmt, team):
        return self.ratings.get((fmt, team), 1500.0)

    def release(self, date):
        while self.pending and self.pending[0][0] <= date:
            _, _, fmt, teams, winner, batting, bowling, venue, totals = heapq.heappop(self.pending)
            if winner != 4:
                a, b = (self.rating(fmt, team) for team in teams)
                expected = 1 / (1 + 10 ** ((b - a) / 400))
                score = 0.5 if winner >= 2 else float(winner == 0)
                change = 24 * (score - expected)
                self.ratings[(fmt, teams[0])] = a + change
                self.ratings[(fmt, teams[1])] = b - change
            for source, target in [(batting, self.batting), (bowling, self.bowling)]:
                for player, (score, volume) in source.items():
                    target[(fmt, player)][0] += score
                    target[(fmt, player)][1] += volume
            if venue:
                self.venues[(fmt, venue)][0] += totals[0]
                self.venues[(fmt, venue)][1] += totals[1]

    def priors(self, fmt, teams, venue, batters, bowler):
        means = {"Test": 0.50, "ODI": 0.77, "T20I": 1.08}
        base = means[fmt]
        bat = [self.batting.get((fmt, player), (0, 0)) for player in batters if player]
        ball = self.bowling.get((fmt, bowler), (0, 0))
        site = self.venues.get((fmt, venue), (0, 0))
        gap = (self.rating(fmt, teams[0]) - self.rating(fmt, teams[1])) / 400
        bat_value = sum((r + 100 * base) / (n + 100) - base for r, n in bat) / 2
        bowl_value = (ball[0] + 180 * base) / (ball[1] + 180) - base
        venue_value = (site[0] + 1200 * base) / (site[1] + 1200) - base
        return [gap, bat_value, bowl_value, venue_value, (len(bat) + bool(bowler)) / 3]

    def dump(self, fmt):
        return {
            "ratings": {name: val for (kind, name), val in self.ratings.items() if fmt == kind},
            "batting": {name: val for (kind, name), val in self.batting.items() if fmt == kind},
            "bowling": {name: val for (kind, name), val in self.bowling.items() if fmt == kind},
            "venues": {name: val for (kind, name), val in self.venues.items() if fmt == kind},
        }


def features(fmt, innings, side, runs, wickets, balls, limit, target, lead, elapsed, recent, priors):
    test = fmt == "Test"
    return [
        innings / 4, side, runs / 300, wickets / 10, balls / (600 if test else limit),
        max(0, (2700 - elapsed) / 2700 if test else (limit - balls) / limit), bool(target),
        max(0, (target or runs) - runs) / 300, (runs / max(12, balls)),
        max(0, (target or runs) - runs) / max(12, (2700 - elapsed) if test else limit - balls),
        lead / 300, elapsed / (2700 if test else 2 * limit),
        sum(r for r, w in recent) / 36, sum(w for r, w in recent) / 6, *priors,
    ]


def innings_deliveries(innings):
    for over in innings.get("overs", []):
        for delivery in over["deliveries"]:
            extras = delivery.get("extras", {})
            legal = not (extras.get("wides", 0) or extras.get("noballs", 0))
            wickets = sum(w["kind"] != "retired hurt" for w in delivery.get("wickets", []))
            yield delivery, int(legal), wickets


def parse_match(data, fmt, identity, date, winner, history, protocol):
    info = data["info"]
    teams, venue = info["teams"], info.get("venue", "")
    listing = data.get("innings", [])
    limit = 2700 if fmt == "Test" else 6 * int(info.get("overs", LIMITS[fmt] // 6))
    regulation = [inn for inn in listing if not inn.get("super_over")]
    modified = bool(info["outcome"].get("method")) or any(
        inn.get("target") and round(float(inn["target"]["overs"]) * 10) != (limit // 6) * 10 for inn in regulation
    )
    totals = [0, 0]
    completed = [0, 0]
    elapsed = observed = 0
    batting = defaultdict(lambda: [0, 0])
    bowling = defaultdict(lambda: [0, 0])
    rows = []
    reconstruction = []
    transitions = np.zeros((3, 3, 8, 2), dtype=np.int64)
    for ordinal, innings in enumerate(regulation, start=1):
        side = teams.index(innings["team"])
        other = 1 - side
        runs = int(innings.get("penalty_runs", {}).get("pre", 0))
        post = int(innings.get("penalty_runs", {}).get("post", 0))
        balls = wickets = 0
        recent = deque(maxlen=12)
        after = list(innings_deliveries(innings))
        final_score = runs + post + sum(ball["runs"]["total"] for ball, _, _ in after)
        target = (totals[other] - totals[side] + 1 if completed[other] == 2 else 0) if fmt == "Test" else (totals[other] + 1 if ordinal == 2 and not modified else 0)
        usable = bool(after) and not (modified and ordinal >= 2)
        last_checkpoint = -1
        sampled = 0
        roles = ("", "", "")

        def capture():
            priors = history.priors(fmt, teams, venue, roles[:2], roles[2])
            point = features(fmt, ordinal, side, runs, wickets, balls, limit, target,
                             totals[side] + runs - totals[other], elapsed, recent, priors)
            stage = min(2, int((elapsed if fmt == "Test" else balls) * 3 / (2700 if fmt == "Test" else limit)))
            return (point, winner, final_score, runs, identity, stage, ordinal, balls, date.toordinal(),
                    int(not modified or ordinal != len(regulation)))

        if usable:
            rows.append(capture())
        for index, (delivery, legal, wicket) in enumerate(after):
            scored = delivery["runs"]["total"]
            batter = delivery["batter"]
            bowler = delivery["bowler"]
            roles = (batter, delivery["non_striker"], bowler)
            batting[batter][0] += delivery["runs"]["batter"]
            batting[batter][1] += legal
            bowling[bowler][0] += scored
            bowling[bowler][1] += legal
            if legal:
                phase = min(2, balls * 3 // (600 if fmt == "Test" else limit))
                transitions[phase, min(2, wickets // 4), min(7, scored), min(1, wicket)] += 1
            balls += legal
            elapsed += legal
            observed += 1
            runs += scored
            wickets += wicket
            recent.append((scored, wicket))
            stage_end = index == len(after) - 1 or wickets >= 10 or (target and runs >= target)
            if usable and legal and balls != last_checkpoint and not stage_end and balls % protocol["fixed_strides"][fmt] == 0                     and sampled < protocol["checkpoints_per_innings"][fmt]:
                rows.append(capture())
                sampled += 1
                last_checkpoint = balls
        runs += post
        totals[side] += runs
        completed[side] += 1
        reconstruction.append([side, runs, wickets, balls, len(after)])
    for innings in listing:
        if innings.get("super_over"):
            observed += sum(1 for _ in innings_deliveries(innings))
    history_record = (identity, fmt, teams, winner, dict(batting), dict(bowling), venue, (sum(totals), elapsed))
    info_record = [str(identity), fmt, date.isoformat(), winner, observed, modified, reconstruction]
    return rows, history_record, info_record, transitions


def save_partition(path, rows):
    x, y, score, runs, group, stage, innings, ball, date, score_mask = zip(*rows, strict=True)
    pending = path.with_suffix(".pending.npz")
    np.savez_compressed(pending, x=np.asarray(x, dtype=np.float32), y=y, score=score, runs=runs, group=group,
                        stage=stage, innings=innings, ball=ball, date=date, score_mask=score_mask)
    pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(BUILD / "corpus"))
    args = parser.parse_args()
    out = ROOT / args.out
    out.mkdir(parents=True, exist_ok=True)
    resources = budget(420_000_000)
    protocol = read_json(ROOT / "references/protocol.json")
    first_cut, second_cut = (dt.date.fromisoformat(protocol[key]) for key in ["train_before", "calibration_before"])
    records = []
    skipped = Counter()
    ordered = available_archives()
    for archive, entry, identity in ordered:
        with archive.open(entry) as source:
            data = json.load(source)
        info = data["info"]
        fmt = FORMATS.get(info["match_type"])
        if not fmt or info.get("team_type") != "international" or info.get("gender") != "male" or info["balls_per_over"] != 6:
            skipped["outside cohort"] += 1
            continue
        winner = result(info)
        if winner is None or not data.get("innings") or len(info["teams"]) != 2:
            skipped["unavailable outcome or innings"] += 1
            continue
        date, finish = (dt.date.fromisoformat(info["dates"][index]) for index in [0, -1])
        records.append((date, identity, fmt, finish, winner, archive, entry))
    records.sort(key=lambda row: row[:2])
    for fmt in LIMITS:
        if not any(row[2] == fmt and row[0] >= second_cut for row in records):
            raise ValueError(f"No evaluation dates for {fmt}; verify official archive format and eligibility.")
    if len({identity for _, identity, *_ in records}) != len(records):
        raise ValueError("Match identities are not distinct")
    all_rows = defaultdict(list)
    groups = Counter()
    counts = Counter()
    example = {}
    history = History()
    frozen_priors = None
    gaps = Counter()
    ordered_match = {}
    transitions = {fmt: np.zeros((3, 3, 8, 2), dtype=np.int64) for fmt in LIMITS}
    for date, identity, fmt, finish, winner, archive, entry in records:
        history.release(min(date, first_cut))
        if date >= first_cut and frozen_priors is None:
            frozen_priors = {kind: history.dump(kind) for kind in LIMITS}
        split = "train" if date < first_cut else "calibration" if date < second_cut else "test"
        with archive.open(entry) as source:
            data = json.load(source)
        rows, prior, evidence, transition_counts = parse_match(data, fmt, identity, date, winner, history, protocol)
        if not rows:
            skipped["no eligible checkpoints"] += 1
            continue
        counts[fmt] += evidence[4]
        if split == "train":
            transitions[fmt] += transition_counts
        groups[(fmt, split)] += 1
        all_rows[(fmt, split)].extend(rows)
        if split == "train":
            heapq.heappush(history.pending, (finish + dt.timedelta(days=protocol["archive_lag_days"]), *prior))
        has_slots = fmt != "Test" or winner == 2
        if split == "test" and has_slots and not evidence[5]:
            example[fmt] = (identity, data)
        gaps[fmt] += int(evidence[5])
        evidence.append(split)
        ordered_match[identity] = evidence

    for (fmt, split), rows in all_rows.items():
        save_partition(out / f"{fmt}-{split}.npz", rows)
    write_json(out / "priors.json", frozen_priors)
    write_json(out / "transitions.json", {fmt: value.tolist() for fmt, value in transitions.items()})
    write_json(out / "matches.json", list(ordered_match.values()))
    write_json(out / "manifest.json", {
        "protocol": protocol["id"], "features": FEATURES, "deliveries": dict(counts), "skipped": dict(skipped),
        "groups": {f"{kind}/{split}": count for (kind, split), count in groups.items()}, "modified_matches": dict(gaps),
        "partition_sha256": {path.name: digest(path) for path in sorted(out.glob("*.npz"))},
        "transition_sha256": digest(out / "transitions.json"),
        "prior_sha256": digest(out / "priors.json"), "match_sha256": digest(out / "matches.json"),
        "resource_start": resources, "resource_end": budget(), "numpy": np.__version__,
    })
    for fmt, (identity, data) in example.items():
        write_json(BUILD / "replays" / f"{fmt}.json", {"id": identity, "cricsheet": data})
    print(json.dumps(read_json(out / "manifest.json"), indent=2))

if __name__ == "__main__":
    main()
