"""Which blocks let the logistic model transfer to previously unseen jobs?"""

import json

import numpy as np
from dataset import REPORTS, SHA256, load
from ensemble import REFERENCE, locked_selection, validation_engine
from features import extract
from threadpoolctl import threadpool_limits
from train import adjusted, estimator, inputs, metrics
from unseen_jobs import FOLDS, job_group


def without_blocks(docs, pairs, y, train, test):
    assert not np.intersect1d(pairs[train, 0], pairs[test, 0]).size
    info, _, blocks = extract(docs, pairs, train)
    original = locked_selection()["logistic"]
    # Keep all other coefficients, relative class thresholds and regularization fixed.
    keep = {
        "full": (0, 1, 2, 3, 4),
        "no_jd": (0, 1, 3, 4),
        "no_individual_text": (0, 3, 4),
        "overlap_and_scalars": (0, 3),
        "jd_only_control": (2,),
    }
    result = {}
    for name, columns in keep.items():
        weights = [v if i in columns else 0 for i, v in enumerate(original["config"])]
        x = inputs(info, blocks, "logistic", weights)
        x.eliminate_zeros()
        clf = estimator("logistic", weights).fit(x[train], y[train])
        p = clf.predict_proba(x[test])
        # The JD-only diagnostic must not see CV-specific BM25 or skills.
        z = blocks[0][test, :3] if 0 in columns else np.zeros((len(test), 3))
        result[name] = adjusted(p, z, original).argmax(1)
    return result


def run():
    docs, pairs, y, _, train, val = load(include_validation=True)
    groups = np.array([job_group(d) for d in docs])[pairs[:, 1]]
    reference = without_blocks(docs, pairs, y, train, val)
    cold = {k: np.full(len(val), -1) for k in reference}
    for i in range(FOLDS):
        print("Holding out job group", i, flush=True)
        learn = train[groups[train] != i]
        mask = groups[val] == i
        assert not np.intersect1d(pairs[learn, 1], pairs[val[mask], 1]).size
        for name, pred in without_blocks(docs, pairs, y, learn, val[mask]).items():
            cold[name][mask] = pred
    assert all((v >= 0).all() for v in cold.values())
    valid, _ = validation_engine()
    result = {"data_sha256": SHA256}
    for case, models in (("original", reference), ("unseen", cold)):
        result[case] = {
            "deployed": {
                k: metrics(y[val], np.where(valid, v, 0)) for k, v in models.items()
            },
            "accepted_only": {
                k: metrics(y[val][valid], v[valid]) for k, v in models.items()
            },
        }
        for k, v in result[case]["deployed"].items():
            print(
                case,
                k,
                v["correct"],
                f"acc={v['accuracy']:.4f}",
                f"macro-F1={v['macro_f1']:.4f}",
            )
    reference = json.loads(REFERENCE.read_text())["splits"]["validation"]
    unseen = json.loads((REFERENCE.parent / "unseen-jobs.json").read_text())["unseen"]
    assert result["original"]["deployed"]["full"] == reference["deployed"]["logistic"]
    assert result["unseen"]["deployed"]["full"] == unseen["deployed"]["logistic"]
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "ablation.json").write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        run()
