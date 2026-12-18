"""Stage 2. Select regularization while holding out both CVs and jobs.

The outer job groups from unseen_jobs.py are excluded even during inner
hyperparameter selection. This experiment never replaces the packaged model.
"""

import hashlib
import json
import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from dataset import ROOT, SHA256, load, normalized
from ensemble import paired_bootstrap, validation_engine
from evaluate_v4 import audit_split, predict, report_scores
from threadpoolctl import threadpool_limits
from train import metrics, tune_classes
from unseen_jobs import FOLDS, job_group
from v4 import AS_OF, OUT, evidence, fit, prepare

INNER = 3
REFERENCE = ROOT / "evaluation/local-fit/v4-results.json"
# All schemes retain the same dense, skill, role and shared vocabulary inputs.
# Reduce the influence of individual documents, down to shared terms only.
SCALES = [(1, 2, 3), (0.5, 0.5, 2), (0.5, 0, 1), (0, 0, 1), (0, 0, 0)]
GRID = [
    {"method": "logistic", "C": c, "cv": cv, "jd": jd, "cross": cross, "evidence": 0.18}
    for cv, jd, cross in SCALES
    for c in (1.0, 0.1)
]


def inner_group(text):
    digest = hashlib.sha256(("inner-v4:" + normalized(text)).encode()).digest()
    return int.from_bytes(digest[:8], "big") % INNER


def tune_partition(docs, pairs, y, indices, rules, name):
    """All pairs in this partition receive exactly one doubly held-out prediction."""
    cv, jd = np.array([inner_group(text) for text in docs])[pairs[indices]].T
    probs = np.full((len(GRID), len(indices), 3), np.nan)
    folds = []
    for a in range(INNER):
        for b in range(INNER):
            learn = indices[(cv != a) & (jd != b)]
            pos = np.flatnonzero((cv == a) & (jd == b))
            held = indices[pos]
            assert len(learn) and len(held)
            assert not np.isfinite(probs[:, pos]).any()
            for col in (0, 1):
                assert not np.intersect1d(pairs[learn, col], pairs[held, col]).size
            # Keep only this fold's useful rows to limit memory and CPU use.
            active = np.concatenate([learn, held])
            doc_ids, local_pairs = np.unique(pairs[active].ravel(), return_inverse=True)
            tr, te = np.split(np.arange(len(active)), [len(learn)])
            _, blocks = prepare(
                [docs[i] for i in doc_ids],
                local_pairs.reshape(-1, 2),
                tr,
                (rules[0], rules[1][active]),
            )
            for i, cfg in enumerate(GRID):
                _, probs[i, pos] = fit(cfg, blocks, y[active], tr, te)
            folds.append(
                {"cv_group": a, "job_group": b, "learn": len(tr), "test": len(te)}
            )
            print(
                f"{name}: block {len(folds)}/{INNER**2}, {len(tr)} + {len(te)}",
                flush=True,
            )
    assert np.isfinite(probs).all()
    np.testing.assert_allclose(probs.sum(2), 1)
    candidates = []
    for cfg, p in zip(GRID, probs, strict=True):
        thresholds = tune_classes(p, y[indices])
        score = metrics(y[indices], (p / thresholds).argmax(1))
        candidates.append({"config": cfg, "thresholds": thresholds, "metrics": score})
    candidates.sort(
        key=lambda c: (c["metrics"]["correct"], c["metrics"]["macro_f1"]), reverse=True
    )
    print(
        name, "winner", candidates[0]["config"], candidates[0]["thresholds"], flush=True
    )
    return {"n": len(indices), "folds": folds, "candidates": candidates}


def select():
    docs, pairs, y, _, train, val = load()
    assert not val.size
    groups = np.array([job_group(t) for t in docs])[pairs[:, 1]]
    rules = evidence(docs, pairs)
    choices = {}
    for name in ["full", *map(str, range(FOLDS))]:
        tr = train if name == "full" else train[groups[train] != int(name)]
        choices[name] = tune_partition(docs, pairs, y, tr, rules, name)
        (OUT / "transfer-selection.json").write_text(
            json.dumps(choices, indent=2) + "\n"
        )
    return choices


def evaluate(choices):
    baseline = json.loads(REFERENCE.read_text())
    assert baseline["data_sha256"] == SHA256
    assert baseline["selection"]["as_of"] == AS_OF
    deployed = baseline["selection"]["selected"]
    docs, pairs, y, train, val = audit_split()
    groups = np.array([job_group(t) for t in docs])[pairs[:, 1]]
    rules = evidence(docs, pairs)
    valid, _ = validation_engine()
    assert int((~valid).sum()) == baseline["validation"]["rejected"]
    compared = {}
    for case in ("validation", "unseen"):
        base = np.full(len(val), -1)
        proposed = np.full(len(val), -1)
        for name in ["full"] if case == "validation" else map(str, range(FOLDS)):
            tr = train if name == "full" else train[groups[train] != int(name)]
            pos = (
                np.arange(len(val))
                if name == "full"
                else np.flatnonzero(groups[val] == int(name))
            )
            test = val[pos]
            assert not np.intersect1d(pairs[tr, 0], pairs[test, 0]).size
            if case == "unseen":
                assert not np.intersect1d(pairs[tr, 1], pairs[test, 1]).size
            assert (proposed[pos] == -1).all()
            selection = choices[name]
            assert (
                len(tr) == selection["n"] == sum(r["test"] for r in selection["folds"])
            )
            assert len(selection["candidates"]) == len(GRID)
            chosen = selection["candidates"][0]
            assert chosen["config"] in GRID
            _, blocks = prepare(docs, pairs, tr, rules)
            base[pos], _ = predict(deployed, blocks, y, tr, test)
            proposed[pos], _ = predict(chosen, blocks, y, tr, test)
            print(
                f"{case}: scored {len(test)} pairs (training partition {name})",
                flush=True,
            )
        assert min(proposed.min(), base.min()) >= 0
        prior = (
            baseline["validation"]["v4"]
            if case == "validation"
            else baseline["job_holdout"]["unseen"]
        )
        assert report_scores(y[val], base, valid) == prior
        compared[case] = {
            **report_scores(y[val], proposed, valid),
            "difference_vs_v4": paired_bootstrap(
                y[val],
                np.where(valid, proposed, 0),
                np.where(valid, base, 0),
                pairs[val, 0],
            ),
        }
        print(case, compared[case]["deployed"], flush=True)
    result = {
        "data_sha256": SHA256,
        "as_of": AS_OF,
        "v4_sha256": baseline["artifact_sha256"],
        "grid": GRID,
        "selection": {
            name: {"n": s["n"], "folds": s["folds"], "selected": s["candidates"][0]}
            for name, s in choices.items()
        },
        "full_candidates": choices["full"]["candidates"],
        **compared,
    }
    (OUT / "transfer-v4.json").write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    with threadpool_limits(limits=1):
        evaluate(select())
