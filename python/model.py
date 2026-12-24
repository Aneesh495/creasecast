"""Original joint outcome and remaining-score model with a small temporal head."""

from dataclasses import dataclass

import numpy as np

from ingest import LIMITS


@dataclass(frozen=True)
class Design:
    name: str
    architecture: str
    columns: tuple
    seed: int
    width: int = 0
    shrink: int = 0


def designs(seeds):
    state = tuple(range(12))
    columns = tuple(range(19))
    yield Design("elo-prior", "prior", (14,), 0)
    yield Design("state-only", "linear", state, 19)
    yield Design("simple-pressure", "linear", (0, 1, 3, 5, 6, 7, 10, 11), 19)
    yield Design("state-ratings", "linear", (*state, 14), 19)
    for shrinkage in (25, 150, 600):
        yield Design(f"hierarchical-{shrinkage}", "hazard", state, 19, shrink=shrinkage)
    for shrinkage in (50, 250, 1000):
        yield Design(f"generative-{shrinkage}", "generative", state, 19, shrink=shrinkage)
    for seed in seeds:
        yield Design("temporal", "temporal", columns, seed, 32)
        yield Design("temporal-state", "temporal", tuple(range(14)), seed, 32)
        yield Design("temporal-no-form", "temporal", (*range(12), *range(14, 19)), seed, 32)
        yield Design("temporal-compact", "temporal", columns, seed, 12)


def softmax(logits):
    z = np.exp(logits - logits.max(axis=1, keepdims=True))
    return z / z.sum(axis=1, keepdims=True)


def match_weights(group):
    _, inverse, sizes = np.unique(group, return_inverse=True, return_counts=True)
    weight = 1.0 / sizes[inverse]
    return weight / weight.mean()


def hazard_features(fmt, x, count, shrink, generative):
    pooled = count.sum(axis=(0, 1))
    prior = (pooled + 1) / (pooled.sum() + pooled.size)
    dist = count + shrink * prior
    dist /= dist.sum(axis=(2, 3), keepdims=True)
    phases = np.minimum(2, np.floor(x[:, 4] * 3)).astype(int)
    depth = np.minimum(2, np.floor(x[:, 3] * 2.5)).astype(int)
    active = dist[phases, depth]
    rw = np.arange(8, dtype=float)
    p_wicket = active[:, :, 1].sum(axis=1)
    mean = active.sum(axis=2) @ rw
    balls = x[:, 5] * LIMITS[fmt]
    remaining_wickets = np.maximum(0, 10 - x[:, 3] * 10)
    if generative:
        # E[min(time to the last wicket, allocation)] from the exact binomial survival function.
        horizons = np.minimum(300 if fmt != "Test" else 600, np.ceil(balls)).astype(int)
        left = np.ceil(remaining_wickets).astype(int)
        prob = np.zeros((len(x), 11))
        prob[:, 0] = 1.0
        expected_balls = np.zeros(len(x))
        indexes = np.arange(11)
        for step in range(int(horizons.max(initial=0))):
            survival = np.sum(prob * (indexes[None, :] < left[:, None]), axis=1)
            expected_balls += survival * (horizons > step)
            prob[:, 1:] = prob[:, 1:] * (1 - p_wicket[:, None]) + prob[:, :-1] * p_wicket[:, None]
            prob[:, 0] *= 1 - p_wicket
        variance = np.maximum(0, active.sum(axis=2) @ (rw**2) - mean**2)
        extra = np.sqrt(expected_balls * variance)
        needed = x[:, 7] * 300
        projected = expected_balls * mean
        pressure = (projected - needed) / np.maximum(15, extra)
        return np.column_stack((projected / 300, expected_balls / 300, extra / 100, pressure))
    expected_balls = np.minimum(balls, remaining_wickets / np.maximum(0.005, p_wicket))
    return np.column_stack((p_wicket, mean, expected_balls * mean / 300))


def transform(fmt, x, design, transitions):
    selected = x[:, design.columns].astype(np.float64)
    if design.architecture in ("hazard", "generative"):
        added = hazard_features(fmt, x, transitions, design.shrink, design.architecture == "generative")
        selected = np.column_stack((selected, added))
    return selected


def outputs(x, weights):
    if len(weights) == 2:
        return x @ weights[0] + weights[1], x
    hidden = np.maximum(0, x @ weights[0] + weights[1])
    return hidden @ weights[2] + weights[3], hidden


def fit_capacity(x, group, trainable_parameters):
    """Descriptive capacity versus distinct match groups, not effective degrees of freedom.

    Many prefixes repeat information about one outcome. Counting prefixes as
    independent samples can make a high-capacity fit look much better supported.
    The augmented input rank is an algebraic diagnostic only; for nonlinear
    heads it is neither the parameter rank nor a generalization guarantee.
    """
    x = np.asarray(x, dtype=float)
    group = np.asarray(group)
    if x.ndim != 2 or len(x) == 0 or group.shape != (len(x),) or not np.isfinite(x).all():
        raise ValueError("invalid training design or match groups")
    matches = int(np.unique(group).size)
    rank = int(np.linalg.matrix_rank(np.column_stack((np.ones(len(x)), x))))
    return {"training_rows": len(x), "distinct_matches": matches,
            "input_columns": x.shape[1], "input_rank_with_intercept":rank,
            "trainable_parameters":trainable_parameters,
            "parameters_per_match":trainable_parameters / matches,
            "parameter_count_at_least_match_count":trainable_parameters >= matches}


def fit(x, y, remaining, mask, group, design, epochs, batch, checkpoint=None):
    rng = np.random.default_rng(design.seed)
    center = x.mean(axis=0)
    scale = np.maximum(x.std(axis=0), 0.03)
    x = np.clip((x - center) / scale, -7, 7)
    n, width = x.shape
    if design.width:
        weights = [rng.normal(0, 0.2, (width, design.width)), np.zeros(design.width),
                   rng.normal(0, 0.12, (design.width, 6)), np.zeros(6)]
    else:
        weights = [rng.normal(0, 0.03, (width, 6)), np.zeros(6)]
    initial = [item.copy() for item in weights]
    momentum = [np.zeros_like(item) for item in weights]
    variance = [np.zeros_like(item) for item in weights]
    frequency = match_weights(group)
    target = np.eye(5)[y]
    step = 0
    gradients_l2 = 0
    for epoch in range(epochs):
        order = rng.permutation(n)
        for left in range(0, n, batch):
            ids = order[left:left+batch]
            xx = x[ids]
            predict, hidden = outputs(xx, weights)
            grad = np.column_stack((softmax(predict[:, :5]) - target[ids],
                0.55 * np.clip(predict[:, 5] - remaining[ids], -0.6, 0.6) * mask[ids]))
            grad *= frequency[ids, None] / len(ids)
            if len(weights) == 2:
                computed = [xx.T @ grad + 0.0003 * weights[0], grad.sum(axis=0)]
            else:
                hidden_grad = (grad @ weights[2].T) * (hidden > 0)
                computed = [xx.T @ hidden_grad + 0.0003 * weights[0], hidden_grad.sum(axis=0),
                            hidden.T @ grad + 0.0003 * weights[2], grad.sum(axis=0)]
            step += 1
            for index, gradient in enumerate(computed):
                gradients_l2 += float(np.sum(gradient**2))
                momentum[index] = 0.9 * momentum[index] + 0.1 * gradient
                variance[index] = 0.999 * variance[index] + 0.001 * gradient**2
                rate = 0.003 * (0.4 + 0.6 * (1 - epoch / epochs))
                weights[index] -= rate * (momentum[index] / (1 - 0.9**step)) / (np.sqrt(variance[index] / (1 - 0.999**step)) + 1e-8)
        if checkpoint and (epoch + 1) % 8 == 0:
            checkpoint(epoch + 1, rng.bit_generator.state, step, weights, momentum, variance)
    movement = sum(float(np.sum((w - start)**2)) for w, start in zip(weights, initial))
    if not (0 < movement < np.inf and 0 < gradients_l2 < np.inf):
        raise ArithmeticError("Optimizer movement or gradient is invalid")
    return center, scale, weights, {"steps": step, "epochs": epochs, "weight_movement_l2": movement**0.5,
                                    "gradients_l2": gradients_l2**0.5,
                                    "fit_capacity": fit_capacity(x, group, sum(int(w.size) for w in weights))}


def inference(x, fit_state):
    center, scale, weights, _ = fit_state
    return outputs(np.clip((x - center) / scale, -7, 7), weights)[0]


def prior_logits(x, frequencies):
    score_a = 1 / (1 + 10 ** (-x[:, 14]))
    decisive = frequencies[:2].sum()
    probs = np.column_stack((decisive * score_a, decisive * (1 - score_a),
                             np.broadcast_to(frequencies[2:], (len(x), 3))))
    remaining = x[:, 5] * (0.9 + 0.7 * (x[:, 0] > 0.5)) * (1 - 0.5 * x[:, 3])
    return np.column_stack((np.log(np.maximum(probs, 1e-9)), remaining))


def calibrate(logits, observed, group):
    weights = match_weights(group)
    grid = np.linspace(0.65, 1.75, 45)
    losses = []
    for temperature in grid:
        probs = softmax(logits / temperature)
        losses.append(float(np.average(-np.log(np.maximum(probs[np.arange(len(observed)), observed], 1e-12)), weights=weights)))
    return float(grid[np.argmin(losses)])


def predicted_bands(raw, current, bands):
    return np.maximum(current[:, None], np.round(raw[:, None] * 100 + current[:, None] + np.asarray(bands)[None, :])).astype(int)
