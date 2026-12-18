"""Hold out groups of job descriptions in addition to the existing CV split."""

import hashlib
import json
import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from dataset import REPORTS, ROOT, SHA256, load, normalized
from ensemble import NAMES, fit_predict, locked_selection, validation_engine
from features import extract
from latent_fit import predict
from threadpoolctl import threadpool_limits
from train import adjusted, metrics

FOLDS = 5


def job_group(text):
    digest = hashlib.sha256(normalized(text).encode()).digest()
    return int.from_bytes(digest[:8], "big") % FOLDS


def frozen(file):
    # Use the published settings for each approach. Never rank using this split.
    report = json.loads((ROOT / "evaluation/local-fit" / file).read_text())
    assert report["data_sha256"] == SHA256
    return report["selection"]


def run():
    configs = locked_selection()
    lr = frozen("latent-fit.json")["chosen"]
    # Skip train-fitted fusion weights and the level-2 model, which previously
    # saw labels for jobs that are excluded from the current base fit.
    docs, pairs, truth, _, train, val = load(include_validation=True)
    groups = np.array([job_group(doc) for doc in docs])[pairs[:, 1]]
    # Each fit predicts two disjoint parts of validation. Exclude group i for
    # unseen jobs. Use the SAME fit on group i+1 as a reduced-data control.
    tests = {"unseen": groups[val], "rotated_control": (groups[val] - 1) % FOLDS}
    predicted = {k: {} for k in tests}
    seen = {k: np.zeros(len(val), dtype=bool) for k in tests}
    records = []
    for i in range(FOLDS):
        learn = train[groups[train] != i]
        indices = np.flatnonzero((groups[val] == i) | (groups[val] == (i + 1) % FOLDS))
        test = val[indices]
        print(f"Excluding job group {i}, {len(learn)} training pairs", flush=True)
        assert not np.intersect1d(pairs[learn, 0], pairs[test, 0]).size
        data = extract(docs, pairs, learn)
        scores = fit_predict(data, pairs, truth, learn, test, configs)
        key = (lr["width"], lr["scale"])
        with threadpool_limits(limits=1):
            p, z = predict(data, pairs, truth, learn, test, [key])
        labels = {k: scores[:, j].argmax(1) for j, k in enumerate(NAMES)}
        labels.update(
            equal=scores.mean(1).argmax(1),
            latent=adjusted(p[key], z, lr).argmax(1),
        )
        row = {
            "group": i,
            "train_pairs": len(learn),
            "jobs_in_fit": len(np.unique(pairs[learn, 1])),
        }
        for case, assignment in tests.items():
            mask = assignment[indices] == i
            position = indices[mask]
            seen[case][position] = np.isin(pairs[val[position], 1], pairs[learn, 1])
            row[case] = {
                "pairs": len(position),
                "seen_pairs": int(seen[case][position].sum()),
            }
            for name, values in labels.items():
                output = predicted[case].setdefault(name, np.full(len(val), -1))
                assert (output[position] == -1).all()
                output[position] = values[mask]
        records.append(row)
    assert not seen["unseen"].any()
    assert seen["rotated_control"].sum() == 1690
    valid, _ = validation_engine()
    y = truth[val]
    report = {"data_sha256": SHA256, "folds": records}
    for case, methods in predicted.items():
        assert all((v >= 0).all() for v in methods.values())
        report[case] = {
            "seen_pairs": int(seen[case].sum()),
            "deployed": {
                name: metrics(y, np.where(valid, v, 0)) for name, v in methods.items()
            },
            "accepted_only": {
                name: metrics(y[valid], v[valid]) for name, v in methods.items()
            },
        }
        print(case, flush=True)
        for name, result in report[case]["deployed"].items():
            print(
                name,
                result["correct"],
                f"acc={result['accuracy']:.4f}",
                f"macro-F1={result['macro_f1']:.4f}",
                flush=True,
            )
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "unseen-jobs.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    run()
