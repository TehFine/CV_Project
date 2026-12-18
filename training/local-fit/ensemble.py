"""Compare late fusion with each frozen local classifier. No model is deployed."""

import hashlib
import json
import os
import subprocess

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from dataset import REPORTS, ROOT, SHA256, SOURCE, load
from export import ARTIFACT
from features import extract
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from threadpoolctl import threadpool_limits
from train import adjusted, estimator, inputs, metrics

NAMES = ("logistic", "forest", "xgboost")
SEED = 42
WORKERS = 3
REFERENCE = ROOT / "evaluation/local-fit/results.json"


def locked_selection():
    baseline = json.loads(REFERENCE.read_text())
    selection = baseline["selection"]
    assert selection["data_sha256"] == SHA256
    assert selection["folds"] == 5 and selection["seed"] == SEED
    assert (
        hashlib.sha256(ARTIFACT.read_bytes()).hexdigest() == baseline["artifact_sha256"]
    )
    return selection["models"]


def fit_predict(data, pairs, y, train, held_out, configs):
    """Train each base classifier using the same fold-specific features."""
    assert not np.intersect1d(pairs[train, 0], pairs[held_out, 0]).size
    info, _, blocks = data
    assert info["columns"][:3] == ["tfidf", "bm25", "skillCoverage"]
    probabilities = []
    with threadpool_limits(limits=1, user_api="blas"):
        for name in NAMES:
            cfg = configs[name]
            x = inputs(info, blocks, name, cfg["config"])
            clf = estimator(name, cfg["config"])
            if name != "logistic":
                clf.set_params(n_jobs=WORKERS)
            clf.fit(x[train], y[train])
            np.testing.assert_array_equal(clf.classes_, [0, 1, 2])
            p = clf.predict_proba(x[held_out])
            weights = adjusted(p, blocks[0][held_out, :3], cfg)
            probabilities.append(weights / weights.sum(axis=1, keepdims=True))
            print(f"  {name} finished", flush=True)
    return np.stack(probabilities, axis=1)


def training_predictions(configs):
    docs, pairs, y, _, train, val = load()
    assert not val.size
    groups = pairs[:, 0]
    fold = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
    predictions = np.full((len(train), len(NAMES), 3), np.nan)
    partitions = np.zeros(len(train), dtype=int)
    for i, (learn, test) in enumerate(fold.split(train, y, groups), 1):
        print(f"Train only, fold {i}/5 ({len(learn)} + {len(test)})", flush=True)
        assert not partitions[test].any()
        predictions[test] = fit_predict(
            extract(docs, pairs, learn), pairs, y, learn, test, configs
        )
        partitions[test] = i
    assert partitions.all() and np.isfinite(predictions).all()
    np.testing.assert_allclose(predictions.sum(axis=2), 1)
    for j, name in enumerate(NAMES):
        reference = configs[name]["metrics"]["matrix_ABC"]
        assert metrics(y, predictions[:, j].argmax(1))["matrix_ABC"] == reference
    return predictions, partitions, y


def vote(scores, weights):
    return np.einsum("imc,m->ic", scores, weights).argmax(1)


def weighted_search(scores, y):
    """Simplex in steps of 5%. Favor macro-F1, then equal weights on ties."""

    def choices():
        for i in range(21):
            for j in range(21 - i):
                w = np.array([i, j, 20 - i - j]) / 20
                result = metrics(y, vote(scores, w))
                yield (result["correct"], result["macro_f1"], -w.dot(w), w.tolist())

    return max(choices())[-1]


def stack_inputs(scores):
    return scores.reshape(len(scores), -1)


def train_stack(scores, y):
    return LogisticRegression(C=1, max_iter=350).fit(stack_inputs(scores), y)


def select(scores, partitions, y):
    """Selection estimates only. The validation split is scored after locking."""
    stacked = np.full_like(y, -1)
    for fold in np.unique(partitions):
        learn = partitions != fold
        clf = train_stack(scores[learn], y[learn])
        stacked[~learn] = clf.predict(stack_inputs(scores[~learn]))
    assert stacked.min() >= 0
    weights = weighted_search(scores, y)
    candidates = {
        "equal": scores.mean(1).argmax(1),
        "weighted": vote(scores, weights),
        "stacked": stacked,
    }
    estimates = {k: metrics(y, v) for k, v in candidates.items()}
    winner = max(
        estimates, key=lambda k: (estimates[k]["correct"], estimates[k]["macro_f1"])
    )
    stack = train_stack(scores, y)
    choice = {
        "order": list(NAMES),
        "weights": weights,
        "estimates": estimates,
        "chosen_ensemble": winner,
        "stack": {"coef": stack.coef_.tolist(), "intercept": stack.intercept_.tolist()},
    }
    print("Locked from train only:", winner, "voting weights:", weights, flush=True)
    return choice, stack


def validation_engine():
    """Use both versions' actual gates without writing any CVs to disk."""
    cmd = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        "training/local-fit/check-engine.ts",
        str(SOURCE),
        "validation",
    ]
    engine = json.loads(subprocess.check_output(cmd, cwd=ROOT))
    assert engine["calls"] == 0
    _, valid, _, _, predicted = np.array(engine["rows"]).T
    return valid.astype(bool), predicted


def paired_bootstrap(y, candidate, base, groups, repeats=10000):
    """Resample whole CVs and their pairs together, preserving within-CV dependence."""
    unique, ids = np.unique(groups, return_inverse=True)
    diff = (candidate == y).astype(int) - (base == y).astype(int)
    gains = np.bincount(ids, weights=diff)
    counts = np.bincount(ids)
    rng = np.random.default_rng(SEED)
    selections = rng.integers(len(unique), size=(repeats, len(unique)))
    values = gains[selections].sum(1) / counts[selections].sum(1)
    return {
        "accuracy_difference": float(diff.mean()),
        "ci95": np.quantile(values, [0.025, 0.975]).tolist(),
        "gained": int((diff > 0).sum()),
        "lost": int((diff < 0).sum()),
        "cv_groups": len(unique),
        "repeats": repeats,
    }


def evaluate(choice, stack, configs):
    docs, pairs, truth, _, train, val = load(include_validation=True)
    print("Refitting selected base classifiers on the entire training set", flush=True)
    scores = fit_predict(extract(docs, pairs, train), pairs, truth, train, val, configs)
    np.testing.assert_allclose(scores.sum(axis=2), 1)
    labels = {k: scores[:, i].argmax(1) for i, k in enumerate(NAMES)}
    labels.update(
        equal=scores.mean(1).argmax(1),
        weighted=vote(scores, choice["weights"]),
        stacked=stack.predict(stack_inputs(scores)),
    )
    print("Cross-checking accepted CVs and XGBoost predictions in NestJS", flush=True)
    valid, expected = validation_engine()
    np.testing.assert_array_equal(labels["xgboost"], expected)
    y = truth[val]
    historical = {k: np.where(valid, v, 0) for k, v in labels.items()}
    baseline = json.loads(REFERENCE.read_text())["splits"]["validation"]
    assert (~valid).sum() == baseline["rejected"]
    for k in NAMES:
        assert metrics(y, historical[k]) == baseline["deployed"][k]
        assert metrics(y, labels[k]) == baseline["classifier"][k]
    candidates = choice["estimates"]
    summary = {
        "data_sha256": SHA256,
        "selection": choice,
        "validation": {
            "rejected": int((~valid).sum()),
            "classifier": {k: metrics(y, v) for k, v in labels.items()},
            "deployed": {k: metrics(y, v) for k, v in historical.items()},
            "accepted_only": {
                k: metrics(y[valid], v[valid]) for k, v in labels.items()
            },
            "paired_by_cv": {
                candidate: {
                    k: paired_bootstrap(
                        y, historical[candidate], historical[k], pairs[val, 0]
                    )
                    for k in ("xgboost", "logistic")
                    if candidate != k
                }
                for candidate in (*candidates, "logistic")
            },
        },
    }
    for name, result in summary["validation"]["deployed"].items():
        print(
            name,
            result["correct"],
            f"acc={result['accuracy']:.4f}",
            f"macro-F1={result['macro_f1']:.4f}",
            flush=True,
        )
    (REPORTS / "ensemble.json").write_text(json.dumps(summary, indent=2) + "\n")
    return summary


def run():
    REPORTS.mkdir(parents=True, exist_ok=True)
    configs = locked_selection()
    scores, partitions, y = training_predictions(configs)
    choice, stack = select(scores, partitions, y)
    evaluate(choice, stack, configs)


if __name__ == "__main__":
    run()
