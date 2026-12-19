"""Stage 2. Fit and calibrate a content-gated CV–JD classifier on train only."""

import argparse
import hashlib
import json
import os
import subprocess
from itertools import product
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"

import numpy as np
from dataset import REPORTS, ROOT, SHA256, load, normalized
from export import compact_tree
from scipy import sparse
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.preprocessing import normalize
from threadpoolctl import threadpool_limits
from train import metrics, tune_classes
from unseen_jobs import FOLDS, job_group
from v4 import AS_OF, evidence, fit, prepare

OUT = REPORTS / "v4.1" / "hybrid"
ARTIFACT = ROOT / "backend/src/ai-engine/algorithms/fit-v4.1.json"
SEEDS = (42, 31, 73)
INNER = 5
RELEVANCE, LEVEL = "relevance", "level"
GENERAL, CONTEXT = "general", "context"

# Fixed before evaluating the hybrid. Multipliers are applied before L2
# penalization. The second head learns only from B and C examples.
BLOCKS = (
    "lexical",
    "requirements",
    "cv",
    "job",
    "overlap",
    "topics",
    "roles",
    "roleTopic",
    "topicRole",
)
WEIGHTS = {
    RELEVANCE: [0.05, 0.045, 0.55, 0.45, 0.30, 1.50, 0.85, 0.85, 0.85],
    LEVEL: [0.0, 0.0, 0.35, 1.0, 0.0, 0.75, 0.0, 0.0, 0.0],
}
# The existing v4 XGBoost control. Re-estimate even its thresholds within
# each outer partition. Never look up the label of a particular job.
TREES = {"method": "xgboost", "depth": 5, "rounds": 350, "lambda": 2}
LIMITS = {"recall_b": 0.30, "recall_c": 0.30, "a_to_c": 0.13}
SHIFTS = np.arange(-16, 17) / 20
LEVEL_SHIFTS = np.arange(-12, 13) / 20


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, allow_nan=False, indent=2) + "\n")


def occupations(docs, pairs):
    """Per-document rule scores. The TS process never receives a label."""
    cvs, jobs = (np.unique(side) for side in pairs.T)
    cmd = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        "training/local-fit/occupations.ts",
    ]
    payload = {"documents": docs, "cvs": cvs.tolist(), "jobs": jobs.tolist()}
    response = json.loads(
        subprocess.check_output(cmd, cwd=ROOT, input=json.dumps(payload).encode())
    )
    names = response["names"]
    profiles = np.zeros((2, len(docs), len(names)))
    profiles[0, cvs] = response["cvs"]
    profiles[1, jobs] = response["jobs"]
    return names, profiles


def job_kernel(jd, job_ids, learn):
    """Use only learning jobs as references. Ignore cosine at or below 0.5."""
    _, first = np.unique(job_ids[learn], return_index=True)
    references = normalize(jd[learn[first]])
    _, rows, index = np.unique(job_ids, return_index=True, return_inverse=True)
    cosine = (normalize(jd[rows]) @ references.T).toarray()
    strength = np.clip(2 * cosine.max(1) - 1, 0, 1) ** 2
    return references, strength[index]


def cross(a, b):
    return sparse.csr_matrix(np.einsum("ij,ik->ijk", a, b).reshape(len(a), -1))


def features(docs, pairs, learn, rules, roles, *, prediction=True):
    """Use the v4 tokenizer, vocabulary, scaler and SVD fitted on learn only."""
    info, blocks = prepare(docs, pairs, learn, rules)
    cv, jd = blocks[2:4]
    cv_roles = roles[0, pairs[:, 0]]
    jd_roles = roles[1, pairs[:, 1]]
    blocks = blocks + (
        cross(cv_roles, jd_roles),
        cross(cv_roles, normalize(jd @ info["basis"].T)),
        cross(normalize(cv @ info["basis"].T), jd_roles),
    )
    if not prediction:
        return info, blocks, None, None
    anchors, strength = job_kernel(jd, pairs[:, 1], learn)
    return info, blocks, anchors, strength


def cv_weights(cv_ids):
    _, index, count = np.unique(cv_ids, return_inverse=True, return_counts=True)
    weights = 1 / np.sqrt(count[index])
    return weights / weights.mean()


def fit_binary(blocks, head, y, cv_ids, learn, test, *, balance=True, roles=True):
    if head == LEVEL:
        learn = learn[y[learn] != 0]
    target = y[learn] == 2 if head == LEVEL else y[learn] > 0
    parts = [
        scale * sparse.csr_matrix(block)
        for k, (block, scale) in enumerate(zip(blocks, WEIGHTS[head], strict=True))
        if scale and (roles or k < 6)
    ]
    x = sparse.hstack(parts, format="csr")
    x.eliminate_zeros()
    weights = cv_weights(cv_ids[learn]) if balance else None
    model = LogisticRegression(C=1, max_iter=500, tol=1e-4)
    model.fit(x[learn], target, sample_weight=weights)
    assert model.n_iter_[0] < model.max_iter
    return model, model.decision_function(x[test])


def class_weights(relevance, level):
    eligible, good = expit(relevance), expit(level)
    return np.column_stack((1 - eligible, eligible * (1 - good), eligible * good))


def combine(general, context, strength):
    weight = strength[:, None]
    result = (1 - weight) * general + weight * context
    assert np.isfinite(result).all() and np.all(result >= 0)
    np.testing.assert_allclose(result.sum(axis=1), 1, atol=1e-10)
    return result


def score(weights):
    return np.floor(50 * weights[:, 1] + 100 * weights[:, 2] + 0.5).astype(int)


def general_model(blocks, pairs, y, learn, test, **options):
    models, logits = {}, {}
    for head in (RELEVANCE, LEVEL):
        models[head], logits[head] = fit_binary(
            blocks, head, y, pairs[:, 0], learn, test, **options
        )
    return models, np.column_stack((logits[RELEVANCE], logits[LEVEL]))


def train_models(data, pairs, y, learn, test):
    _, blocks, _, strength = data
    models, logits = general_model(blocks, pairs, y, learn, test)
    models[CONTEXT], probabilities = fit(TREES, blocks[:6], y, learn, test)
    return models, (logits, probabilities, strength[test])


def calibrate(raw, selected):
    """Only offsets and thresholds change between fixed and nested predictions."""
    logits, probabilities, strength = raw
    general = class_weights(*(logits + selected["delta"]).T)
    weighted = probabilities / selected["thresholds"]
    context = weighted / weighted.sum(1, keepdims=True)
    return combine(general, context, strength), {GENERAL: general, CONTEXT: context}


def double_fold(text, seed):
    digest = hashlib.sha256(f"v41/{seed}:{normalized(text)}".encode()).digest()
    return int.from_bytes(digest[:8], "big") % INNER


def folds(docs, pairs, y, branch, seed=42):
    cv, job = pairs.T
    if branch == CONTEXT:
        splitter = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed)
        yield from splitter.split(cv, y, cv)
        return
    groups = np.array([double_fold(text, seed) for text in docs])
    for left, right in product(range(INNER), repeat=2):
        a, b = groups[cv] == left, groups[job] == right
        yield np.flatnonzero(~a & ~b), np.flatnonzero(a & b)


def oof(docs, pairs, y, rules, roles, branch, seed=42):
    answer = np.full((len(pairs), 2 if branch == GENERAL else 3), np.nan)
    sizes = []
    for learn, held in folds(docs, pairs, y, branch, seed):
        assert len(held) and len(learn)
        for side in range(2 if branch == GENERAL else 1):
            assert not np.intersect1d(pairs[learn, side], pairs[held, side]).size
        assert not np.isfinite(answer[held]).any()
        # Only materialize the active rows. No vocabulary, IDF or SVD is
        # carried from another fold or from the full model.
        active = np.concatenate((learn, held))
        ids, local = np.unique(pairs[active], return_inverse=True)
        local = local.reshape(-1, 2)
        tr, te = np.split(np.arange(len(active)), [len(learn)])
        params = [[docs[i] for i in ids], local, tr, (rules[0], rules[1][active])]
        if branch == GENERAL:
            _, blocks, _, _ = features(*params, roles[:, ids], prediction=False)
            for k, head in enumerate((RELEVANCE, LEVEL)):
                _, answer[held, k] = fit_binary(
                    blocks, head, y[active], local[:, 0], tr, te
                )
        else:
            _, blocks = prepare(*params, linear=False)
            _, answer[held] = fit(TREES, blocks, y[active], tr, te)
        sizes.append([len(tr), len(te)])
        print(
            f"{branch} seed {seed}, fold {len(sizes)}: {len(tr)} train, {len(te)} held",
            flush=True,
        )
    assert np.isfinite(answer).all()
    return answer, sizes


def select_offsets(raw, truth):
    """Choose by accuracy + 0.1 macro-F1, with recall and A-to-C constraints."""
    best = None
    for offset in SHIFTS:
        for delta in LEVEL_SHIFTS:
            prob = class_weights(raw[:, 0] + offset, raw[:, 1] + delta)
            labels = prob.argmax(1)
            cm = np.bincount(3 * truth + labels, minlength=9).reshape(3, 3)
            totals, tp = cm.sum(1), cm.diagonal()
            recall = tp / totals
            miss = (
                max(0, LIMITS["recall_b"] - recall[1])
                + max(0, LIMITS["recall_c"] - recall[2])
                + max(0, cm[0, 2] / totals[0] - LIMITS["a_to_c"])
            )
            utility = tp.sum() / len(truth) + 0.1 * np.mean(
                2 * tp / (cm.sum(0) + totals)
            )
            rank = (-miss, utility, -abs(offset) - abs(delta))
            if best is None or rank > best[0]:
                best = rank, [float(offset), float(delta)], labels
    rank, shift, labels = best
    return {
        "delta": shift,
        "limits_met": bool(rank[0] == 0),
        "metrics": metrics(truth, labels),
    }


def select(group):
    docs, pairs, y, _, train, val = load()
    assert not len(val)
    if group is not None:
        # Exclude before splitting into folds, extracting features or calibrating.
        groups = np.array([job_group(t) for t in docs])[pairs[:, 1]]
        train = train[groups != group]
        ids, pairs = np.unique(pairs[train], return_inverse=True)
        docs, pairs, y = [docs[i] for i in ids], pairs.reshape(-1, 2), y[train]
    rules = evidence(docs, pairs)
    names, roles = occupations(docs, pairs)
    runs = [oof(docs, pairs, y, rules, roles, GENERAL, seed) for seed in SEEDS]
    raw = np.vstack([logits for logits, _ in runs])
    chosen = select_offsets(raw, np.tile(y, len(runs)))
    print("General", chosen, flush=True)
    p, sizes = oof(docs, pairs, y, rules, roles, CONTEXT)
    thresholds = tune_classes(p, y)
    print("Context", thresholds, flush=True)
    data = {
        "data_sha256": SHA256,
        "as_of": AS_OF,
        "n": len(y),
        "excluded_job_group": group,
        "occupations": names,
        "blocks": list(BLOCKS),
        "seeds": list(SEEDS),
        "limits": LIMITS,
        "weights": WEIGHTS,
        "trees": TREES,
        "selected": {"delta": chosen["delta"], "thresholds": thresholds},
        GENERAL: {
            **chosen,
            "accuracy_by_seed": [
                metrics(y, class_weights(*(logits + chosen["delta"]).T).argmax(1))[
                    "accuracy"
                ]
                for logits, _ in runs
            ],
            "splits": [sizes for _, sizes in runs],
        },
        CONTEXT: {
            "metrics": metrics(y, (p / thresholds).argmax(1)),
            "splits": sizes,
        },
    }
    path = OUT / ("selection.json" if group is None else f"nested-{group}.json")
    write_json(path, data)
    return data


def export_head(blocks, model, weights, delta):
    """Fold feature scales and calibration into the coefficients used by NestJS."""
    head = {"bias": float(model.intercept_[0] + delta)}
    offset = 0
    for key, block, scale in zip(BLOCKS, blocks, weights, strict=True):
        if scale:
            end = offset + block.shape[1]
            head[key] = (model.coef_[0, offset:end] * scale).tolist()
            offset = end
    assert offset == len(model.coef_[0])
    return head


def validate_selection(settings, group=None):
    assert settings["excluded_job_group"] == group
    assert settings["data_sha256"] == SHA256 and settings["as_of"] == AS_OF
    assert settings["blocks"] == list(BLOCKS) and settings["seeds"] == list(SEEDS)
    assert settings["limits"] == LIMITS and settings["weights"] == WEIGHTS
    assert settings["trees"] == TREES
    chosen = settings["selected"]
    shift, thresholds = chosen["delta"], chosen["thresholds"]
    assert shift == settings[GENERAL]["delta"]
    assert len(shift) == 2 and shift[0] in SHIFTS and shift[1] in LEVEL_SHIFTS
    assert len(thresholds) == 3 and thresholds[0] == 1
    assert all(0.6 <= value <= 1.5 for value in thresholds)
    assert settings[GENERAL]["metrics"]["n"] == len(SEEDS) * settings["n"]
    assert settings[CONTEXT]["metrics"]["n"] == settings["n"]


def load_selection(path):
    """Accept either train-only selection.json or the frozen evaluation report."""
    source = json.loads(path.read_text())
    selection = source.get("selection", source)
    validate_selection(selection)
    return selection


def export(selection):
    validate_selection(selection)
    docs, pairs, y, _, train, val = load()
    assert not len(val) and len(train) == selection["n"]
    chosen = selection["selected"]
    names, roles = occupations(docs, pairs)
    assert selection["occupations"] == names
    data = features(docs, pairs, train, evidence(docs, pairs), roles)
    info, blocks, references, _ = data
    models, _ = train_models(data, pairs, y, train, train)
    learner = json.loads(models[CONTEXT].get_booster().save_raw(raw_format="json"))[
        "learner"
    ]
    forest = learner["gradient_booster"]["model"]
    assert forest["tree_info"] == [0, 1, 2] * TREES["rounds"]
    package = {key: info[key] for key in ("columns", "mean", "scale", "corpus")}
    package.update(
        method="Logistic Regression + XGBoost",
        dataSha256=SHA256,
        asOf=AS_OF,
        trainPairs=len(train),
        occupations=names,
        basis=info["basis"].tolist(),
        # Normalized JD weights in the shared vocabulary only. No CV vectors,
        # labels, row numbers, original text or document identifiers.
        references=[
            list(zip(row.indices.tolist(), row.data.tolist(), strict=True))
            for row in references
        ],
        general={
            head: export_head(blocks, models[head], WEIGHTS[head], chosen["delta"][i])
            for i, head in enumerate((RELEVANCE, LEVEL))
        },
        context={
            "method": "XGBoost",
            "base": json.loads(learner["learner_model_param"]["base_score"]),
            "trees": [compact_tree(tree) for tree in forest["trees"]],
            "thresholds": chosen["thresholds"],
        },
    )
    path = OUT / ARTIFACT.name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(package, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        + "\n"
    )
    print("Exported", path, hashlib.sha256(path.read_bytes()).hexdigest(), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    opts = parser.add_mutually_exclusive_group()
    opts.add_argument("--exclude-job-group", type=int, choices=range(FOLDS))
    opts.add_argument("--export-only", type=Path, metavar="SELECTION")
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        selection = (
            load_selection(args.export_only)
            if args.export_only
            else select(args.exclude_job_group)
        )
        if args.exclude_job_group is None:
            export(selection)
