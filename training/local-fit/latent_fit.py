"""Compare the original LR interaction block to paired latent TF-IDF features."""

import json
import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from dataset import REPORTS, SHA256, load
from ensemble import REFERENCE, locked_selection, paired_bootstrap, validation_engine
from features import extract
from scipy import sparse
from sklearn.decomposition import TruncatedSVD
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.preprocessing import normalize
from threadpoolctl import threadpool_limits
from train import adjusted, estimator, inputs, metrics, tune_classes, tune_match

# Include a baseline with no CV x JD interaction, then test six latent blocks.
WIDTHS = (16, 32, 64)
OPTIONS = [(0, 0)] + [(d, scale) for d in WIDTHS for scale in (1, 3)]


def latent_vectors(cv, jd, pairs, learn):
    """Fit the shared basis using just one row per distinct learning document."""
    ids = np.concatenate((pairs[learn, 0], pairs[learn, 1]))
    _, first = np.unique(ids, return_index=True)
    documents = sparse.vstack((cv[learn], jd[learn]), format="csr")[first]
    basis = TruncatedSVD(n_components=max(WIDTHS), random_state=42).fit(documents)
    return basis.transform(cv), basis.transform(jd)


def predict(data, pairs, y, learn, held_out, candidates):
    assert not np.intersect1d(pairs[learn, 0], pairs[held_out, 0]).size
    info, _, blocks = data
    cfg = locked_selection()["logistic"]["config"]
    base = inputs(info, blocks[:4], "logistic", cfg[:4])
    cv, jd = latent_vectors(blocks[1], blocks[2], pairs, learn)
    probabilities = {}
    for width, scale in candidates:
        x = base
        if width:
            a, b = normalize(cv[:, :width]), normalize(jd[:, :width])
            cross = np.einsum("ij,ik->ijk", a, b).reshape(len(y), -1)
            x = sparse.hstack((base, scale * cross), format="csr")
            del cross
        clf = estimator("logistic", cfg).fit(x[learn], y[learn])
        probabilities[width, scale] = clf.predict_proba(x[held_out])
        print(f"  SVD={width}, scale={scale}, iterations={clf.n_iter_[0]}", flush=True)
        del x
    return probabilities, blocks[0][held_out, :3]


def select():
    docs, pairs, y, _, train, val = load()
    assert not val.size
    scores = {c: np.full((len(y), 3), np.nan) for c in OPTIONS}
    z = np.zeros_like(scores[OPTIONS[0]])
    folds = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42)
    for k, (learn, held_out) in enumerate(folds.split(train, y, pairs[:, 0]), 1):
        print(f"CV groups, fold {k}/5", flush=True)
        probs, z[held_out] = predict(
            extract(docs, pairs, learn), pairs, y, learn, held_out, OPTIONS
        )
        for cfg, output in probs.items():
            scores[cfg][held_out] = output
    estimates = []
    for (width, scale), p in scores.items():
        np.testing.assert_allclose(p.sum(1), 1)
        cuts = tune_classes(p, y)
        estimates.append(
            {
                "width": width,
                "scale": scale,
                "thresholds": cuts,
                "metrics": metrics(y, (p / cuts).argmax(1)),
            }
        )
    chosen = max(
        estimates, key=lambda v: (v["metrics"]["correct"], v["metrics"]["macro_f1"])
    )
    choice = chosen.copy()
    tune_match(scores[choice["width"], choice["scale"]], z, y, choice)
    print("Selected on train only:", choice, flush=True)
    return {"estimates": estimates, "chosen": choice}


def evaluate(selection):
    cfg = selection["chosen"]
    docs, pairs, y, _, train, val = load(include_validation=True)
    trial = (cfg["width"], cfg["scale"])
    data = extract(docs, pairs, train)
    probabilities, z = predict(data, pairs, y, train, val, [trial])
    labels = adjusted(probabilities[trial], z, cfg).argmax(1)
    valid, xgb = validation_engine()
    baseline = json.loads(REFERENCE.read_text())["splits"]["validation"]
    prior = locked_selection()["logistic"]
    info, _, blocks = data
    features = inputs(info, blocks, "logistic", prior["config"])
    clf = estimator("logistic", prior["config"]).fit(features[train], y[train])
    lr = adjusted(clf.predict_proba(features[val]), z, prior).argmax(1)
    reference = {"xgboost": xgb, "logistic": lr}
    for name, v in reference.items():
        assert metrics(y[val], v) == baseline["classifier"][name]
        assert metrics(y[val], np.where(valid, v, 0)) == baseline["deployed"][name]
    deployed = np.where(valid, labels, 0)
    report = {
        "data_sha256": SHA256,
        "selection": selection,
        "validation": {
            "rejected": int((~valid).sum()),
            "classifier": metrics(y[val], labels),
            "deployed": metrics(y[val], deployed),
            "accepted_only": metrics(y[val][valid], labels[valid]),
            "paired_by_cv": {
                name: paired_bootstrap(
                    y[val], deployed, np.where(valid, v, 0), pairs[val, 0]
                )
                for name, v in reference.items()
            },
        },
    }
    print("Validation:", report["validation"], flush=True)
    (REPORTS / "latent-fit.json").write_text(json.dumps(report, indent=2) + "\n")
    return report


if __name__ == "__main__":
    REPORTS.mkdir(parents=True, exist_ok=True)
    with threadpool_limits(limits=1):
        evaluate(select())
