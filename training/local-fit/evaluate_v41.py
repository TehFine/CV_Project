"""Verify the frozen v4.1 artifact, then test new jobs without selecting on validation."""

import hashlib
import json
import os
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"

import numpy as np
from dataset import ROOT, SHA256, SOURCE
from dataset import comparison as historical_sample
from ensemble import locked_selection, paired_bootstrap
from evaluate_v4 import audit_split, predict, ranking, report_scores, run_ts
from threadpoolctl import threadpool_limits
from train import adjusted, estimator, inputs, metrics
from unseen_jobs import FOLDS, job_group
from v4 import AS_OF, evidence
from v41 import (
    ARTIFACT,
    CONTEXT,
    GENERAL,
    OUT,
    calibrate,
    features,
    general_model,
    occupations,
    score,
    train_models,
    validate_selection,
    write_json,
)

REFERENCE = ROOT / "evaluation/local-fit"
NAME = "v4.1-results.json"
CACHE_KEY = hashlib.sha256(
    ARTIFACT.read_bytes()
    + Path(__file__).read_bytes()
    + (ROOT / "training/local-fit/v41.py").read_bytes()
    + (ROOT / "training/local-fit/v4.py").read_bytes()
    + SHA256.encode()
).hexdigest()


def settings(group=None):
    name = "selection.json" if group is None else f"nested-{group}.json"
    if (OUT / name).exists():
        data = json.loads((OUT / name).read_text())
    else:
        saved = json.loads((REFERENCE / NAME).read_text())
        data = saved["selection"] if group is None else saved["nested_selection"][group]
    validate_selection(data, group)
    return data


def comparison(truth, valid, pairs, labels, previous):
    pred = np.where(valid, labels, 0)
    base = np.where(valid, previous, 0)
    stats = paired_bootstrap(truth, pred, base, pairs[:, 0])
    by_job = paired_bootstrap(truth, pred, base, pairs[:, 1])
    return {
        "by_cv": stats,
        "by_job": {
            "job_groups": by_job["cv_groups"],
            "ci95": by_job["ci95"],
            "repeats": by_job["repeats"],
        },
    }


def training_labels(truth, learn):
    """Keep row indices aligned while withholding labels outside the fit."""
    labels = np.full_like(truth, -1)
    labels[learn] = truth[learn]
    return labels


def interpolation_probes(docs, pairs, train):
    """Unlabelled partial job descriptions, never used in a score or a fit."""
    extra, rows = [], []
    _, first = np.unique(pairs[train, 1], return_index=True)
    for cv, jd in pairs[train[first]]:
        words = docs[jd].split()
        if len(words) < 80:
            continue
        for size in (12, len(words) // 2):
            rows.append((cv, len(docs) + len(extra)))
            extra.append(" ".join(words[:size]))
        if len(rows) == 64:
            break
    return docs + extra, np.vstack((pairs, rows))


def audit():
    digest = hashlib.sha256(ARTIFACT.read_bytes()).hexdigest()
    if (OUT / ARTIFACT.name).exists():
        assert ARTIFACT.read_bytes() == (OUT / ARTIFACT.name).read_bytes()
    else:
        assert digest == json.loads((REFERENCE / NAME).read_text())["artifact_sha256"]
    saved = json.loads(ARTIFACT.read_text())
    assert saved["dataSha256"] == SHA256 and saved["asOf"] == AS_OF
    config = settings()
    previous = json.loads((REFERENCE / "v4-results.json").read_text())
    assert previous["data_sha256"] == SHA256
    docs, pairs, y, train, val = audit_split()
    assert len(train) == config["n"] == saved["trainPairs"]
    # Exact training JDs dominate the labelled benchmark. Exercise the other
    # paths too, without making extra rows part of the accuracy denominator.
    docs, pairs = interpolation_probes(docs, pairs, train)
    rules = evidence(docs, pairs)
    names, roles = occupations(docs, pairs)
    assert names == config["occupations"] == saved["occupations"]
    data = features(docs, pairs, train, rules, roles)
    info, blocks, anchors, strength = data
    for key in ("columns", "corpus"):
        assert info[key] == saved[key]
    for key in ("basis", "mean", "scale"):
        np.testing.assert_allclose(info[key], saved[key], atol=1e-10)
    assert len(saved["references"]) == anchors.shape[0]
    fitting = training_labels(y, train)
    _, raw = train_models(data, pairs, fitting, train, np.arange(len(pairs)))
    weights, parts = calibrate(raw, config["selected"])
    labels, points = weights.argmax(1), score(weights)
    v4, v4_points = predict(
        previous["selection"]["selected"], blocks[:6], fitting, train, val
    )
    print("Verifying the published v3 and v4 baselines", flush=True)
    engine = run_ts("check-engine", [str(SOURCE), "validation"])
    _, accepted, quality, v3_points, v3 = np.array(engine["rows"]).T
    valid = accepted.astype(bool)
    assert engine["calls"] == 0
    for name, base in [("v3", v3), ("v4", v4)]:
        assert report_scores(y[val], base, valid) == previous["validation"][name]
    result = report_scores(y[val], labels[val], valid)
    assert config["selected"]["thresholds"] == previous["other_family"]["thresholds"]
    assert (
        report_scores(y[val], parts[CONTEXT][val].argmax(1), valid)["deployed"]
        == previous["other_family"]["deployed"]
    )
    print("Frozen validation", result, flush=True)
    print(
        "Checking TypeScript classification, class weights, context and quality",
        flush=True,
    )
    payload = {
        "documents": docs,
        "pairs": pairs.tolist(),
        "asOf": AS_OF,
        "validation": val.tolist(),
    }
    checked = run_ts("check-v4", ["v4.1"], json.dumps(payload).encode())
    seen = np.array(checked["rows"])
    assert checked["calls"] == 0
    np.testing.assert_array_equal(
        checked["quality"], np.column_stack((accepted, quality))
    )
    np.testing.assert_array_equal(seen[:, 0], labels)
    np.testing.assert_array_equal(seen[:, 1], points)
    # XGBoost uses float32 probabilities. Labels and rounded scores must still agree exactly.
    np.testing.assert_allclose(seen[:, 2:5], weights, atol=1e-6, rtol=0)
    np.testing.assert_allclose(seen[:, 5], strength, atol=1e-10, rtol=0)
    probes = support(strength[len(y) :])
    assert probes["zero"] and probes["partial"]
    print("Matched on all", len(y), "pairs and", probes["n"], "probes", flush=True)
    valid_ids = val[valid]
    # The same subset as v3/v4. Only select row indices, never run the sidecar.
    sample, _ = historical_sample(pairs[: len(y)], train, val, y)
    ix = np.searchsorted(val, sample)
    np.testing.assert_array_equal(val[ix], sample)
    reference = previous["sample128"]
    subset = {
        "rejected": int((~valid[ix]).sum()),
        "v3": report_scores(y[sample], v3[ix], valid[ix]),
        "v4": report_scores(y[sample], v4[ix], valid[ix]),
        "v4.1": report_scores(y[sample], labels[sample], valid[ix]),
    }
    assert all(subset[k] == reference[k] for k in ("rejected", "v3", "v4"))
    validation = {
        "rejected": int((~valid).sum()),
        "v3": previous["validation"]["v3"],
        "v4": previous["validation"]["v4"],
        "v4.1": result,
        "ablation": {
            k: report_scores(y[val], p[val].argmax(1), valid) for k, p in parts.items()
        },
        "context": support(strength[val]),
        "change": {
            k: comparison(y[val], valid, pairs[val], labels[val], base)
            for k, base in [("v3", v3), ("v4", v4)]
        },
        "ranking_accepted": {
            k: ranking(y[valid_ids], values[valid], pairs[valid_ids, 1])
            for k, values in [
                ("v3", v3_points),
                ("v4", v4_points),
                ("v4.1", points[val]),
            ]
        },
    }
    return {
        "data_sha256": SHA256,
        "artifact_sha256": digest,
        "selection": config,
        "parity": {
            "pairs": len(y),
            "unlabelled_probes": probes,
            "class_weight_error_max": float(np.max(np.abs(seen[:, 2:5] - weights))),
            "context_error_max": float(np.max(np.abs(seen[:, 5] - strength))),
            "unchanged_gate_and_quality": len(val),
            "fetch_calls": checked["calls"],
        },
        "validation": validation,
        "sample128": subset,
    }, valid


def support(strength):
    return {
        "n": len(strength),
        "zero": int(np.count_nonzero(strength == 0)),
        "partial": int(np.count_nonzero((strength > 0) & (strength < 1 - 1e-10))),
        "full": int(np.count_nonzero(strength >= 1 - 1e-10)),
        "mean": float(strength.mean()),
    }


def outer_predictions(docs, pairs, y, train, val, groups):
    """Train once per outer split. Labels of validation pairs are never inputs."""
    previous = json.loads((REFERENCE / "v4-results.json").read_text())
    rules = evidence(docs, pairs)
    _, roles = occupations(docs, pairs)
    for i in range(FOLDS):
        cache = OUT / f"outer-{i}.npz"
        if cache.exists():
            with np.load(cache) as saved:
                assert str(saved["cache_key"]) == CACHE_KEY
                result = {key: saved[key] for key in saved.files}
            expected = np.flatnonzero(
                (groups[val] == i) | (groups[val] == (i + 1) % FOLDS)
            )
            assert result["positions"].tolist() == expected.tolist()
            del result["positions"]
            del result["cache_key"]
            print("Using completed outer fold", i, flush=True)
            yield result
            continue
        learn = train[groups[train] != i]
        pos = np.flatnonzero((groups[val] == i) | (groups[val] == (i + 1) % FOLDS))
        test = val[pos]
        assert not np.intersect1d(pairs[learn, 0], pairs[test, 0]).size
        fitting = training_labels(y, learn)
        print("Refitting without job group", i, flush=True)
        data = features(docs, pairs, learn, rules, roles)
        base, _ = predict(
            previous["selection"]["selected"], data[1][:6], fitting, learn, test
        )
        _, raw = train_models(data, pairs, fitting, learn, test)
        # Reproduce v3 on the identical folds for paired confidence intervals.
        v3 = locked_selection()["xgboost"]
        dense, _, cv, jd, shared = data[1][:5]
        x = inputs(data[0], [dense, cv, jd, shared], "xgboost", v3["config"])
        old = estimator("xgboost", v3["config"]).set_params(n_jobs=2)
        old.fit(x[learn], fitting[learn])
        v3_labels = adjusted(old.predict_proba(x[test]), dense[test, :3], v3).argmax(1)
        result = {
            "v3": v3_labels,
            "v4": base,
            "logits": raw[0],
            "probabilities": raw[1],
            "strength": raw[2],
        }
        for name, options in (
            ("without_cv_weights", {"balance": False}),
            ("without_occupations", {"roles": False}),
        ):
            _, variant = general_model(data[1], pairs, fitting, learn, test, **options)
            result[name] = variant
        OUT.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(
            cache,
            cache_key=np.array(CACHE_KEY),
            positions=np.flatnonzero(
                (groups[val] == i) | (groups[val] == (i + 1) % FOLDS)
            ),
            **result,
        )
        yield result


def held_jobs(valid):
    """Refit each test variant on the exact learning rows used for the v4 audit."""
    docs, pairs, y, train, val = audit_split()
    groups = np.array([job_group(text) for text in docs])[pairs[:, 1]]
    runs = outer_predictions(docs, pairs, y, train, val, groups)
    return summarize_jobs(valid, pairs, y, train, val, groups, runs)


def summarize_jobs(valid, pairs, y, train, val, groups, runs):
    """Apply frozen and nested calibration to the same out-of-fold predictions."""
    previous = json.loads((REFERENCE / "v4-results.json").read_text())
    baseline = previous["job_holdout"]
    reference = json.loads((REFERENCE / "unseen-jobs.json").read_text())
    assert reference["data_sha256"] == previous["data_sha256"] == SHA256
    fixed = settings()["selected"]
    nested = [settings(i) for i in range(FOLDS)]
    cases = {"unseen": groups[val], "rotated_control": (groups[val] - 1) % FOLDS}
    names = (
        "v3",
        "v4",
        "v4.1",
        "nested",
        "general_only",
        "context_only",
        "without_cv_weights",
        "without_occupations",
    )
    predictions = {k: {name: np.full(len(val), -1) for name in names} for k in cases}
    exposure = {k: np.full(len(val), np.nan) for k in cases}
    rows = []
    for i, result in enumerate(runs):
        learn = train[groups[train] != i]
        pos = np.flatnonzero((groups[val] == i) | (groups[val] == (i + 1) % FOLDS))
        assert len(learn) == nested[i]["n"]
        raw = result["logits"], result["probabilities"], result["strength"]
        new, branches = calibrate(raw, fixed)
        strict, _ = calibrate(raw, nested[i]["selected"])
        fitted = {
            "v3": result["v3"],
            "v4": result["v4"],
            "v4.1": new.argmax(1),
            "nested": strict.argmax(1),
            "general_only": branches[GENERAL].argmax(1),
            "context_only": branches[CONTEXT].argmax(1),
        }
        for name in ("without_cv_weights", "without_occupations"):
            variant = result[name]
            alternate, _ = calibrate((variant, raw[1], raw[2]), fixed)
            fitted[name] = alternate.argmax(1)
        row = {
            "group": i,
            "train_pairs": len(learn),
            "jobs_in_fit": len(np.unique(pairs[learn, 1])),
        }
        for case, assignment in cases.items():
            mask = assignment[pos] == i
            ix = pos[mask]
            seen = np.isin(pairs[val[ix], 1], pairs[learn, 1])
            assert case != "unseen" or not seen.any()
            row[case] = {"pairs": len(ix), "seen_pairs": int(seen.sum())}
            assert not np.isfinite(exposure[case][ix]).any()
            exposure[case][ix] = raw[2][mask]
            for name, labels in fitted.items():
                predictions[case][name][ix] = labels[mask]
        rows.append(row)
    assert rows == baseline["folds"] == reference["folds"]
    report = {"folds": rows}
    for case, candidates in predictions.items():
        assert all((x >= 0).all() for x in candidates.values())
        assert np.isfinite(exposure[case]).all()
        results = {
            k: report_scores(y[val], pred, valid) for k, pred in candidates.items()
        }
        assert results["v4"] == baseline[case]
        for key in ("accepted_only", "deployed"):
            assert results["v3"][key] == reference[case][key]["xgboost"]
        assert results["context_only"] == baseline["other_family"][case]
        results["majority"] = metrics(y[val], np.zeros(len(val), dtype=int))
        results["context"] = support(exposure[case])
        for base in ("v3", "v4"):
            results["change_vs_" + base] = {
                k: comparison(
                    y[val], valid, pairs[val], candidates[k], candidates[base]
                )
                for k in ("v4.1", "nested")
            }
        # Report the difficult subset where no job exceeds the similarity floor.
        mask = exposure[case] == 0
        if case == "unseen":
            results["no_similar_job"] = {
                k: report_scores(y[val][mask], candidates[k][mask], valid[mask])
                for k in ("v3", "v4", "v4.1", "nested")
            }
        report[case] = results
        print(case, "frozen", results["v4.1"]["deployed"], flush=True)
        print(case, "nested", results["nested"]["deployed"], flush=True)
    return report, nested


def evaluate():
    report, valid = audit()
    report["job_holdout"], report["nested_selection"] = held_jobs(valid)
    write_json(OUT / NAME, report)
    print("Results", OUT / NAME, flush=True)


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        evaluate()
