"""Audit the frozen v4 model. No fitting, ranking or calibration on validation labels."""

import hashlib
import json
import os
import subprocess

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from dataset import ROOT, SHA256, SOURCE, comparison, load
from ensemble import REFERENCE, paired_bootstrap
from threadpoolctl import threadpool_limits
from train import metrics
from unseen_jobs import FOLDS, job_group
from v4 import ARTIFACT, AS_OF, OUT, evidence, fit, prepare


def run_ts(script, args=(), payload=None):
    cmd = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        f"training/local-fit/{script}.ts",
        *args,
    ]
    return json.loads(subprocess.check_output(cmd, cwd=ROOT, input=payload))


def audit_split():
    """Keep document order identical to selection even if rows are interleaved.

    Randomized SVD consumes the distinct documents in numeric ID order. A
    validation row occurring earlier in the JSONL must never change that order.
    """
    training_docs, fitting_pairs, _, _, _, _ = load()
    docs, pairs, y, _, train, val = load(include_validation=True)
    ids = np.full(len(docs), -1)
    ids[pairs[train].ravel()] = fitting_pairs.ravel()
    extra = np.flatnonzero(ids < 0)
    ids[extra] = np.arange(len(training_docs), len(docs))
    ordered = [docs[i] for i in np.argsort(ids)]
    assert ordered[: len(training_docs)] == training_docs
    np.testing.assert_array_equal(ids[pairs[train]], fitting_pairs)
    return ordered, ids[pairs], y, train, val


def predict(selected, blocks, y, train, test, mask=None):
    _, p = fit(selected["config"], blocks, y, train, test, mask)
    assert np.isfinite(p).all()
    w = p / selected["thresholds"]
    scores = (50 * w[:, 1] + 100 * w[:, 2]) / w.sum(1)
    return w.argmax(1), np.floor(scores + 0.5).astype(int)


def report_scores(truth, labels, valid):
    # Keep historical v3 convention separate from actual responses (no label
    # on rejected CVs). Report the raw classifier and accepted subset as well.
    return {
        "deployed": metrics(truth, np.where(valid, labels, 0)),
        "accepted_only": metrics(truth[valid], labels[valid]),
        "classifier": metrics(truth, labels),
    }


def ranking(truth, scores, jobs):
    result = {}
    for cls, name in enumerate(("C_vs_A", "C_vs_B")):
        wins = ties = total = count = 0
        for jd in np.unique(jobs):
            higher = scores[(jobs == jd) & (truth == 2)]
            lower = scores[(jobs == jd) & (truth == cls)]
            if len(higher) and len(lower):
                differences = higher[:, None] - lower
                wins += int((differences > 0).sum())
                ties += int((differences == 0).sum())
                total += differences.size
                count += 1
        result[name] = {"jobs": count, "pairs": total, "wins": wins, "ties": ties}
    return result


def ablate(columns, blocks, y, train, val, chosen, valid):
    # Eliminate columns after standardization. Do not choose new thresholds.
    priority = {"required", "preferred", "requiredCoverage", "preferredCoverage"}
    time = {"timed", "monthsMet", "monthsShort", "monthsUnknown", "experienceRatio"}
    role = {key for key in columns if key.startswith("family_")} | {
        "sameRole",
        "roleCosine",
    }
    groups = {
        "all_new": set(columns),
        "role": role,
        "skills": set(columns) - role,
        "time": time | {"evidencedRequired"},
        "priority": priority | {"evidencedRequired"},
    }
    result = {}
    for name, remove in groups.items():
        assert remove <= set(columns)
        mask = np.array([key not in remove for key in columns])
        pred, _ = predict(chosen, blocks, y, train, val, mask)
        score = report_scores(y[val], pred, valid)
        result[name] = {"removed": sorted(remove), **score}
        print(f"Without {name}: {score['deployed']['correct']}/{len(val)}", flush=True)
    return result


def unseen_jobs(docs, pairs, y, train, val, rules, chosen, other, valid):
    # Match unseen_jobs.py exactly, including its reduced-data control.
    groups = np.array([job_group(doc) for doc in docs])[pairs[:, 1]]
    tests = {"unseen": groups[val], "rotated_control": (groups[val] - 1) % FOLDS}
    variants = {"v4": chosen, "other_family": other}
    labels = {key: {name: np.full(len(val), -1) for name in tests} for key in variants}
    records = []
    for i in range(FOLDS):
        learn = train[groups[train] != i]
        idx = np.flatnonzero((groups[val] == i) | (groups[val] == (i + 1) % FOLDS))
        test = val[idx]
        assert not np.intersect1d(pairs[learn, 0], pairs[test, 0]).size
        print(f"Holding out job group {i + 1}/{FOLDS}", flush=True)
        _, blocks = prepare(docs, pairs, learn, rules)
        pred = {
            key: predict(v, blocks, y, learn, test)[0] for key, v in variants.items()
        }
        row = {
            "group": i,
            "train_pairs": len(learn),
            "jobs_in_fit": len(np.unique(pairs[learn, 1])),
        }
        for name, assignment in tests.items():
            mask = assignment[idx] == i
            pos = idx[mask]
            seen = np.isin(pairs[val[pos], 1], pairs[learn, 1])
            row[name] = {"pairs": len(pos), "seen_pairs": int(seen.sum())}
            for key in variants:
                assert (labels[key][name][pos] == -1).all()
                labels[key][name][pos] = pred[key][mask]
        records.append(row)
    reference = json.loads((REFERENCE.parent / "unseen-jobs.json").read_text())
    assert reference["data_sha256"] == SHA256 and records == reference["folds"]
    assert sum(r["unseen"]["seen_pairs"] for r in records) == 0
    assert sum(r["rotated_control"]["seen_pairs"] for r in records) == 1690
    assert all((v >= 0).all() for cases in labels.values() for v in cases.values())
    return {
        "folds": records,
        **{name: report_scores(y[val], v, valid) for name, v in labels["v4"].items()},
        "other_family": {
            name: report_scores(y[val], v, valid)
            for name, v in labels["other_family"].items()
        },
    }


def evaluate():
    OUT.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(ARTIFACT.read_bytes()).hexdigest()
    if (OUT / "selection.json").exists():
        selection = json.loads((OUT / "selection.json").read_text())
        assert ARTIFACT.read_bytes() == (OUT / "fit-v4.json").read_bytes()
    else:
        report = json.loads((REFERENCE.parent / "v4-results.json").read_text())
        assert digest == report["artifact_sha256"]
        selection = report["selection"]
    artifact = json.loads(ARTIFACT.read_text())
    chosen = selection["selected"]
    assert selection["data_sha256"] == artifact["dataSha256"] == SHA256
    assert selection["as_of"] == artifact["asOf"] == AS_OF
    assert chosen == selection["candidates"][0]
    assert all(artifact[k] == chosen[k] for k in ("config", "thresholds"))
    docs, pairs, y, train, val = audit_split()
    rules = evidence(docs, pairs)
    info, blocks = prepare(docs, pairs, train, rules)
    for key in ("columns", "corpus", "mean", "scale"):
        assert artifact[key] == info[key], key
    if "basis" in artifact:
        np.testing.assert_allclose(artifact["basis"], info["basis"], atol=1e-10)
    labels, scores = predict(chosen, blocks, y, train, np.arange(len(y)))
    print("Checking v3 acceptance and previously published baseline", flush=True)
    engine = run_ts("check-engine", [str(SOURCE), "validation"])
    assert engine["calls"] == 0
    _, accepted, quality, old_scores, old = np.array(engine["rows"]).T
    valid = accepted.astype(bool)
    base = json.loads(REFERENCE.read_text())["splits"]["validation"]
    assert (~valid).sum() == base["rejected"]
    old_results = report_scores(y[val], old, valid)
    assert old_results["deployed"] == base["deployed"]["xgboost"]
    assert old_results["classifier"] == base["classifier"]["xgboost"]
    new = labels[val]
    full = report_scores(y[val], new, valid)
    print("Frozen v4 validation", full["deployed"], flush=True)
    print("Checking all TypeScript labels and rounded scores", flush=True)
    payload = {
        "documents": docs,
        "pairs": pairs.tolist(),
        "asOf": AS_OF,
        "validation": val.tolist(),
    }
    checked = run_ts("check-v4", payload=json.dumps(payload).encode())
    assert checked["calls"] == 0
    observed = np.array(checked["rows"])
    np.testing.assert_array_equal(
        checked["quality"], np.column_stack([accepted, quality])
    )
    np.testing.assert_array_equal(observed[:, 0], labels)
    np.testing.assert_array_equal(observed[:, 1], scores)
    print(f"All {len(y)} labels and scores match", flush=True)
    sample, reference = comparison(pairs, train, val, y)
    vi = np.searchsorted(val, sample)
    np.testing.assert_array_equal(val[vi], sample)
    jobs = pairs[val[valid], 1]
    overview = {
        "data_sha256": SHA256,
        "artifact_sha256": digest,
        "selection": selection,
        "columns": info["columns"],
        "vocabulary_size": len(info["corpus"]["terms"]),
        "parity": {
            "labels": len(y),
            "scores": len(y),
            "unchanged_gate_and_quality": len(val),
            "fetch_calls": checked["calls"],
        },
        "train_in_sample": metrics(y[train], labels[train]),
        "validation": {
            "rejected": int((~valid).sum()),
            "v3": old_results,
            "v4": full,
            "bootstrap": paired_bootstrap(
                y[val], np.where(valid, new, 0), np.where(valid, old, 0), pairs[val, 0]
            ),
            "bootstrap_accepted": paired_bootstrap(
                y[val][valid], new[valid], old[valid], pairs[val[valid], 0]
            ),
            "ranking_accepted": {
                "v3": ranking(y[val][valid], old_scores[valid], jobs),
                "v4": ranking(y[val][valid], scores[val][valid], jobs),
            },
        },
        "sample128": {
            "rejected": int((~valid[vi]).sum()),
            "v3": report_scores(y[sample], old[vi], valid[vi]),
            "v4": report_scores(y[sample], labels[sample], valid[vi]),
            "saved_predictions": {
                name: metrics(y[sample], pred) for name, pred in reference.items()
            },
        },
    }
    other = next(
        v
        for v in selection["candidates"]
        if v["config"]["method"] != chosen["config"]["method"]
    )
    print(
        "Refitting the other model family with its frozen train-only settings",
        flush=True,
    )
    other_labels, _ = predict(other, blocks, y, train, val)
    overview["other_family"] = {
        "config": other["config"],
        "thresholds": other["thresholds"],
        "bootstrap_vs_v3": paired_bootstrap(
            y[val],
            np.where(valid, other_labels, 0),
            np.where(valid, old, 0),
            pairs[val, 0],
        ),
        **report_scores(y[val], other_labels, valid),
    }
    overview["ablations"] = ablate(
        rules[0]["columns"], blocks, y, train, val, chosen, valid
    )
    overview["job_holdout"] = unseen_jobs(
        docs, pairs, y, train, val, rules, chosen, other, valid
    )
    print("Unseen jobs", overview["job_holdout"]["unseen"]["deployed"], flush=True)
    (OUT / "v4-results.json").write_text(
        json.dumps(overview, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    with threadpool_limits(limits=1, user_api="blas"):
        evaluate()
