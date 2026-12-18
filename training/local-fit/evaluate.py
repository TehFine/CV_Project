"""Compare the frozen v3 scorer with v2, all train-selected classifiers and 1850."""

import csv
import hashlib
import json
import subprocess

import numpy as np
from dataset import REPORTS, ROOT, SHA256, SOURCE, comparison, load
from export import ARTIFACT
from features import extract
from train import adjusted, estimator, inputs, metrics, weighted_prediction


def gains(clf, columns):
    # Group total reduction in training loss, not a linear percentage of a CV score.
    total = {"tfidf_and_terms": 0.0, "bm25": 0.0, "skills": 0.0, "lengths": 0.0}
    for key, gain in clf.get_booster().get_score(importance_type="total_gain").items():
        i = int(key[1:])
        name = columns[i].lower() if i < len(columns) else "tfidf"
        group = (
            "skills"
            if "skill" in name
            else "bm25"
            if name == "bm25"
            else "lengths"
            if name.endswith(("length", "terms"))
            else "tfidf_and_terms"
        )
        total[group] += gain
    return {key: value / sum(total.values()) for key, value in total.items()}


def evaluate():
    REPORTS.mkdir(parents=True, exist_ok=True)
    path = REPORTS / "selection.json"
    if path.exists():
        selection = json.loads(path.read_text())
    else:
        # A fresh checkout can evaluate the shipped classifier without tuning.
        reference = json.loads((ROOT / "evaluation/local-fit/results.json").read_text())
        assert (
            reference["artifact_sha256"]
            == hashlib.sha256(ARTIFACT.read_bytes()).hexdigest()
        )
        selection = reference["selection"]
    artifact = json.loads(ARTIFACT.read_text())
    chosen = selection["selected"]
    config = selection["models"][chosen]
    assert (
        chosen == "xgboost"
        and selection["data_sha256"] == artifact["dataSha256"] == SHA256
    )
    assert config["thresholds"] == artifact["thresholds"]
    assert config["match_weights"] == artifact["matchWeights"]
    assert config["config"] == [artifact["depth"], artifact["rounds"]]
    docs, pairs, y, lines, train, val = load(include_validation=True)
    comparison_rows, references = comparison(pairs, train, val, y)
    print("Scoring v2 + v3 with NestJS, network disabled...", flush=True)
    command = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        "training/local-fit/check-engine.ts",
        str(SOURCE),
    ]
    engine = json.loads(subprocess.check_output(command, cwd=ROOT))
    old, valid, quality, score, predicted = np.array(engine.pop("rows")).T
    assert len(old) == len(y) and engine["calls"] == 0
    info, dense, blocks = extract(docs, pairs, train)
    assert (
        info["columns"] == artifact["columns"] and info["corpus"] == artifact["corpus"]
    )
    raw = {"weighted": weighted_prediction(dense[:, :3], selection["weighted"])}
    for name, cfg in selection["models"].items():
        print("Verifying", name, flush=True)
        x = inputs(info, blocks, name, cfg["config"])
        clf = estimator(name, cfg["config"]).fit(x[train], y[train])
        w = adjusted(clf.predict_proba(x), blocks[0][:, :3], cfg)
        raw[name] = w.argmax(axis=1)
        if name == chosen:
            expected = np.floor(
                0.5 + (50 * w[:, 1] + 100 * w[:, 2]) / w.sum(axis=1)
            ).astype(int)
            np.testing.assert_array_equal(predicted, raw[name])
            np.testing.assert_array_equal(score, expected)
            engine.update(identicalLabels=len(y), identicalFitScores=len(y))
            importance = gains(clf, info["columns"])

    # v2's invalid result is A. Apply that same convention to all deployed paths.
    deployed = {
        "always_A": np.zeros_like(y),
        "v2": old,
        **{k: np.where(valid, v, 0) for k, v in raw.items()},
    }
    splits = {
        "train": train,
        "validation": val,
        "comparison": comparison_rows,
        "all": np.arange(len(y)),
    }
    results = {
        "selection": selection,
        "checks": engine,
        "gain_share": importance,
        "artifact_sha256": hashlib.sha256(ARTIFACT.read_bytes()).hexdigest(),
        "splits": {},
    }
    for name, ids in splits.items():
        accepted = ids[valid[ids] == 1]
        data = {
            "cvs": len(set(pairs[ids, 0])),
            "jobs": len(set(pairs[ids, 1])),
            "unseen_job_pairs": int(sum(~np.isin(pairs[ids, 1], pairs[train, 1]))),
            "rejected": int(len(ids) - len(accepted)),
            "deployed": {k: metrics(y[ids], v[ids]) for k, v in deployed.items()},
            "classifier": {k: metrics(y[ids], v[ids]) for k, v in raw.items()},
            "accepted_only": metrics(y[accepted], predicted[accepted]),
        }
        if name == "comparison":
            data["reference"] = {k: metrics(y[ids], v) for k, v in references.items()}
        results["splits"][name] = data
        for algo, result in data["deployed"].items():
            print(
                name,
                algo,
                result["correct"],
                result["n"],
                round(result["accuracy"], 4),
                round(result["macro_f1"], 4),
                flush=True,
            )
    with (REPORTS / "predictions.csv").open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "line",
                "split",
                "comparison_order",
                "valid_cv",
                "quality",
                "fit_score",
                "truth",
                "v2",
                "v3",
                *raw.keys(),
                *references.keys(),
            ]
        )
        order = {idx: i for i, idx in enumerate(comparison_rows)}
        for i, (line, split) in enumerate(lines):
            writer.writerow(
                [
                    line,
                    split,
                    order[i] + 1 if i in order else "",
                    valid[i],
                    quality[i] if valid[i] else "",
                    score[i] if valid[i] else "",
                    "ABC"[y[i]],
                    "ABC"[old[i]],
                    "ABC"[deployed[chosen][i]],
                    *["ABC"[v[i]] for v in raw.values()],
                    *[
                        "ABC"[v[order[i]]] if i in order else ""
                        for v in references.values()
                    ],
                ]
            )
    (REPORTS / "results.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    evaluate()
