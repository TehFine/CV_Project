"""Train v4 using grouped train folds only, then export the selected local model."""

import argparse
import json
import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import subprocess

import numpy as np
from dataset import REPORTS, ROOT, SHA256, load
from export import compact_tree
from features import extract
from scipy import sparse
from sklearn.decomposition import TruncatedSVD
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.preprocessing import StandardScaler, normalize
from threadpoolctl import threadpool_limits
from train import estimator, metrics, tune_classes

AS_OF = "2026-12-01"
OUT = REPORTS / "v4"
ARTIFACT = ROOT / "backend/src/ai-engine/algorithms/fit-v4.json"
SEED = 42
# Preserve the previously selected 16-dimensional pairwise representation.
# C controls L2 regularization. Also vary the scale of individual vocabulary,
# interactions and evidence so features cannot win by their units alone.
LINEAR = [
    {"method": "logistic", "C": c, "cv": cv, "jd": jd, "cross": cross, "evidence": w}
    for cv, jd, cross in [(1, 2, 3), (0.5, 1, 2), (0.5, 2, 4)]
    for c in (0.25, 1.0, 4.0)
    for w in (0.05, 0.18)
]
TREES = [
    {"method": "xgboost", "depth": 4, "rounds": 200, "lambda": 6},
    {"method": "xgboost", "depth": 5, "rounds": 350, "lambda": 2},
]


def evidence(docs, pairs):
    """No labels or partition information is available to the rule engine."""
    cmd = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        "training/local-fit/v4-features.ts",
    ]
    payload = {"documents": docs, "pairs": pairs.tolist(), "asOf": AS_OF}
    data = json.loads(
        subprocess.check_output(cmd, cwd=ROOT, input=json.dumps(payload).encode())
    )
    values = np.array(data.pop("values"))
    assert np.isfinite(values).all() and values.shape == (
        len(pairs),
        len(data["columns"]),
    )
    return data, values


def prepare(docs, pairs, train, rules, linear=True):
    info, _, (dense, cv, jd, overlap, _) = extract(docs, pairs, train)
    meta, values = rules
    scaler = StandardScaler().fit(values[train])
    info["columns"] += meta["columns"]
    info["mean"] += scaler.mean_.tolist()
    info["scale"] += scaler.scale_.tolist()
    pair = None
    if linear:
        ids = np.concatenate((pairs[train, 0], pairs[train, 1]))
        _, first = np.unique(ids, return_index=True)
        unique = sparse.vstack((cv[train], jd[train]), format="csr")[first]
        svd = TruncatedSVD(n_components=64, random_state=SEED).fit(unique)
        basis = svd.components_[:16]
        info["basis"] = basis
        a, b = normalize(cv @ basis.T), normalize(jd @ basis.T)
        pair = sparse.csr_matrix(np.einsum("ij,ik->ijk", a, b).reshape(len(pairs), -1))
    return info, (dense, scaler.transform(values), cv, jd, overlap, pair)


def fit(cfg, blocks, y, train, test, mask=None):
    dense, rules, cv, jd, overlap, cross = blocks
    if mask is not None:
        rules = rules * mask
    if cfg["method"] == "logistic":
        x = sparse.hstack(
            [
                0.1 * dense,
                cfg["evidence"] * rules,
                cfg["cv"] * cv,
                cfg["jd"] * jd,
                overlap,
                cfg["cross"] * cross,
            ],
            format="csr",
        )
        model = LogisticRegression(C=cfg["C"], max_iter=500, tol=1e-4)
    else:
        x = sparse.hstack([dense, rules, cv, jd, overlap], format="csr")
        model = estimator("xgboost", [cfg["depth"], cfg["rounds"]])
        model.set_params(n_jobs=3, reg_lambda=cfg["lambda"])
    x.eliminate_zeros()
    model.fit(x[train], y[train])
    np.testing.assert_array_equal(model.classes_, [0, 1, 2])
    return model, model.predict_proba(x[test])


def select():
    docs, pairs, y, _, train, val = load()
    assert not val.size
    rules = evidence(docs, pairs)
    print("Training evidence", rules[0]["coverage"], flush=True)
    configs = LINEAR + TREES
    probs = np.full((len(configs), len(train), 3), np.nan)
    folds = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
    splits = []
    for k, (learn, test) in enumerate(folds.split(train, y, pairs[:, 0]), 1):
        assert not np.intersect1d(pairs[learn, 0], pairs[test, 0]).size
        print(f"Training fold {k}/5, {len(learn)} + {len(test)}", flush=True)
        info, blocks = prepare(docs, pairs, learn, rules)
        splits.append(
            {
                "learn": len(learn),
                "held_out": len(test),
                "vocabulary": len(info["corpus"]["terms"]),
            }
        )
        for i, cfg in enumerate(configs):
            with threadpool_limits(limits=1, user_api="blas"):
                _, probs[i, test] = fit(cfg, blocks, y, learn, test)
            if cfg["method"] == "xgboost" or i == len(LINEAR) - 1:
                print(f"  {i + 1}/{len(configs)} models completed", flush=True)
    assert np.isfinite(probs).all()
    np.testing.assert_allclose(probs.sum(2), 1, rtol=1e-5)
    candidates = []
    for cfg, p in zip(configs, probs, strict=True):
        thresholds = tune_classes(p, y)
        score = metrics(y, (p / thresholds).argmax(1))
        candidates.append({"config": cfg, "thresholds": thresholds, "metrics": score})
    order = sorted(
        candidates,
        key=lambda v: (v["metrics"]["correct"], v["metrics"]["macro_f1"]),
        reverse=True,
    )
    selected = order[0]
    report = {
        "data_sha256": SHA256,
        "as_of": AS_OF,
        "seed": SEED,
        "folds": splits,
        "training": rules[0]["coverage"],
        "candidates": order,
        "selected": selected,
    }
    print("Selected from training", selected, flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "selection.json").write_text(json.dumps(report, indent=2) + "\n")
    return report


def export(selection):
    docs, pairs, y, _, train, val = load()
    assert not val.size and selection["data_sha256"] == SHA256
    selected = selection["selected"]
    cfg = selected["config"]
    assert selected == selection["candidates"][0]
    rules = evidence(docs, pairs)
    info, blocks = prepare(docs, pairs, train, rules, cfg["method"] == "logistic")
    model, _ = fit(cfg, blocks, y, train, train)
    data = {key: info[key] for key in ("columns", "mean", "scale", "corpus")}
    data.update(
        config=cfg,
        thresholds=selected["thresholds"],
        dataSha256=SHA256,
        asOf=AS_OF,
        trainPairs=len(train),
    )
    if cfg["method"] == "logistic":
        weights = np.concatenate(
            [
                np.repeat(0.1, blocks[0].shape[1]),
                np.repeat(cfg["evidence"], blocks[1].shape[1]),
                np.repeat([cfg["cv"], cfg["jd"], 1.0], blocks[2].shape[1]),
                np.repeat(cfg["cross"], blocks[-1].shape[1]),
            ]
        )
        data.update(
            method="Logistic Regression",
            base=model.intercept_.tolist(),
            basis=info["basis"].tolist(),
            coef=(model.coef_ * weights).tolist(),
        )
    else:
        learner = json.loads(model.get_booster().save_raw(raw_format="json"))["learner"]
        forest = learner["gradient_booster"]["model"]
        assert forest["tree_info"] == [0, 1, 2] * cfg["rounds"]
        data.update(
            method="XGBoost",
            base=json.loads(learner["learner_model_param"]["base_score"]),
            trees=[compact_tree(tree) for tree in forest["trees"]],
        )
    path = OUT / "fit-v4.json"
    path.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        + "\n"
    )
    print("Exported candidate to", path, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export-only", action="store_true")
    args = parser.parse_args()
    with threadpool_limits(limits=1, user_api="blas"):
        settings = (
            json.loads((OUT / "selection.json").read_text())
            if args.export_only
            else select()
        )
        export(settings)
