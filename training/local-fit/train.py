"""Select weights and class thresholds using only the 6,294 training pairs."""

import json
import os
from itertools import product

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "4"

import numpy as np
from dataset import REPORTS, SHA256, load
from features import extract
from scipy import sparse
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix
from sklearn.model_selection import StratifiedGroupKFold
from xgboost import XGBClassifier

# Relative regularization of scalar, CV, JD, shared and paired TF-IDF features.
LINEAR = [
    (0.10, 1, 2, 1, 0),
    (0.10, 1, 2, 1, 2),
    (0.10, 1, 2, 1, 1),
    (0.05, 0.5, 1, 0.5, 1),
    (0.10, 0.5, 1.5, 0.5, 2),
    (0.10, 0.5, 2, 0.5, 3),
    (0.10, 1, 3, 0.5, 2),
]
FOREST = [(1, "sqrt"), (3, "sqrt"), (2, 0.15)]
BOOST = [(depth, rounds) for depth in (4, 5, 6) for rounds in (100, 175, 250, 350)]
OPTIONS = {"logistic": LINEAR, "forest": FOREST, "xgboost": BOOST}


def metrics(y, labels):
    cm = confusion_matrix(y, labels, labels=[0, 1, 2])
    n, predicted, hits = cm.sum(1), cm.sum(0), cm.diagonal()
    return {
        "n": len(y),
        "correct": int(hits.sum()),
        "accuracy": float(hits.sum() / len(y)),
        "macro_f1": float(np.mean(2 * hits / (n + predicted))),
        "recall": (hits / n).tolist(),
        "matrix_ABC": cm.tolist(),
    }


def inputs(info, blocks, name, config):
    if name == "logistic":
        return sparse.hstack(
            [weight * x for weight, x in zip(config, blocks, strict=True)], format="csr"
        )
    if name == "xgboost":
        return sparse.hstack(blocks[:4], format="csr")
    # Trees learn interactions directly. Keep the 100 prominent coordinates per side.
    dense, cv, jd, shared, _ = blocks
    columns = np.union1d(info["cvTerms"], info["jdTerms"])
    return np.hstack(
        [
            dense,
            cv[:, info["cvTerms"]].toarray(),
            jd[:, info["jdTerms"]].toarray(),
            shared[:, columns].toarray(),
        ]
    )


def estimator(name, config):
    if name == "logistic":
        return LogisticRegression(C=1, max_iter=350, tol=0.0001)
    if name == "forest":
        return RandomForestClassifier(
            n_estimators=200,
            min_samples_leaf=config[0],
            max_features=config[1],
            n_jobs=6,
            random_state=42,
        )
    return XGBClassifier(
        n_estimators=config[1],
        max_depth=config[0],
        learning_rate=0.12,
        min_child_weight=4,
        subsample=0.9,
        colsample_bytree=0.6,
        reg_lambda=2,
        n_jobs=6,
        random_state=42,
        device="cpu",
    )


def tune_classes(probs, truth):
    # Relative odds against class A. Both thresholds equal to 1 gives plain argmax.
    def candidates():
        for b in range(60, 151, 5):
            for c in range(60, 151, 5):
                ratios = [1, b / 100, c / 100]
                pred = np.argmax(probs / ratios, axis=1)
                yield (
                    np.count_nonzero(pred == truth),
                    -abs(b - 100) - abs(c - 100),
                    ratios,
                )

    return max(candidates())[2]


def tune_weights(signals, y):
    # Joint search over three non-negative weights and two ordered cut points.
    best = None
    low, high = np.triu_indices(100, k=1)
    low += 1
    high += 1
    for i in range(21):
        for j in range(21 - i):
            w = np.array([i, j, 20 - i - j]) / 20
            scores = np.floor(100 * signals.dot(w) + 0.5).astype(int)
            hist = np.bincount(101 * y + scores, minlength=303).reshape(3, 101)
            below = np.column_stack((np.zeros(3, dtype=int), np.cumsum(hist, axis=1)))
            hits = (
                below[0, low]
                + below[1, high]
                - below[1, low]
                + below[2, -1]
                - below[2, high]
            )
            idx = int(hits.argmax())
            if best is None or hits[idx] > best[0]:
                best = (int(hits[idx]), w.tolist(), [int(low[idx]), int(high[idx])])
    return {"weights": best[1], "cuts": best[2]}


def weighted_prediction(signals, cfg):
    scores = np.floor(100 * signals.dot(cfg["weights"]) + 0.5)
    return np.digitize(scores, cfg["cuts"])


def adjusted(probs, z, cfg):
    # Keep the odds of B fixed. Shift weight from A to C as evidence of a
    # lexical/skill match increases. z uses statistics from the fitting fold.
    shift = np.exp(z @ cfg["match_weights"])
    return (probs / cfg["thresholds"]) * np.column_stack(
        (1 / shift, np.ones(len(z)), shift)
    )


def tune_match(probs, z, truth, cfg):
    def candidates():
        for weights in product((0, 0.025, 0.05, 0.10, 0.20, 0.30), repeat=3):
            pred = adjusted(probs, z, dict(cfg, match_weights=weights)).argmax(axis=1)
            yield int(np.count_nonzero(pred == truth)), -sum(weights), weights

    cfg["match_weights"] = max(candidates())[2]
    cfg["metrics"] = metrics(truth, adjusted(probs, z, cfg).argmax(axis=1))


def tune():
    docs, pairs, y, _, train, val = load()
    assert len(val) == 0
    signals = np.zeros((len(y), 3))
    z = np.zeros_like(signals)
    probs = {
        (name, cfg): np.zeros((len(y), 3))
        for name, grid in OPTIONS.items()
        for cfg in grid
    }
    folds = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42)
    groups = pairs[:, 0]
    for i, (tr, te) in enumerate(folds.split(train, y, groups), 1):
        print(f"Fold {i}/5: {len(tr)} + {len(te)}", flush=True)
        assert not set(groups[tr]).intersection(groups[te])
        info, dense, blocks = extract(docs, pairs, tr)
        assert info["columns"][:3] == ["tfidf", "bm25", "skillCoverage"]
        signals[te] = dense[te, :3]
        z[te] = blocks[0][te, :3]
        for (name, cfg), prob in probs.items():
            if name == "xgboost":
                continue
            x = inputs(info, blocks, name, cfg)
            model = estimator(name, cfg).fit(x[tr], y[tr])
            prob[te] = model.predict_proba(x[te])
        # Train one sequence per depth, evaluate its prefixes on the held-out fold.
        x = inputs(info, blocks, "xgboost", None)
        for depth in sorted({d for d, _ in BOOST}):
            rounds = [n for d, n in BOOST if d == depth]
            model = estimator("xgboost", (depth, max(rounds))).fit(x[tr], y[tr])
            for n in rounds:
                probs["xgboost", (depth, n)][te] = model.predict_proba(
                    x[te], iteration_range=(0, n)
                )
            print(f"  XGBoost depth={depth} done", flush=True)
    chosen = {}
    weighted = tune_weights(signals, y)
    weighted.update(metrics=metrics(y, weighted_prediction(signals, weighted)))
    print("weighted", weighted, flush=True)
    for (name, cfg), prob in probs.items():
        assert np.allclose(prob.sum(axis=1), 1)
        cuts = tune_classes(prob, y)
        result = metrics(y, np.argmax(prob / cuts, axis=1))
        print(name, cfg, cuts, result["accuracy"], result["macro_f1"], flush=True)
        if name not in chosen or (result["accuracy"], result["macro_f1"]) > (
            chosen[name]["metrics"]["accuracy"],
            chosen[name]["metrics"]["macro_f1"],
        ):
            chosen[name] = {"config": cfg, "thresholds": cuts, "metrics": result}
    for name, cfg in chosen.items():
        tune_match(probs[name, cfg["config"]], z, y, cfg)
    selection = max(
        chosen,
        key=lambda n: (
            chosen[n]["metrics"]["accuracy"],
            chosen[n]["metrics"]["macro_f1"],
        ),
    )
    report = {
        "data_sha256": SHA256,
        "folds": 5,
        "seed": 42,
        "selected": selection,
        "weighted": weighted,
        "models": chosen,
    }
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "selection.json").write_text(json.dumps(report, indent=2) + "\n")
    print("Selected:", selection, flush=True)


if __name__ == "__main__":
    tune()
