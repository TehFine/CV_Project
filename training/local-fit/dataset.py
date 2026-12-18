"""Only read the existing fit split and saved predictions. No model imports."""

import hashlib
import json
from pathlib import Path
from random import Random

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "training/cv-feedback-vi/data/cv-jd/fit.jsonl"
REPORTS = ROOT / "evaluation/reports/local-fit"
REFERENCE = ROOT / "evaluation/fit"
LABELS = ["No Fit", "Potential Fit", "Good Fit"]
SHA256 = "1b611c514e5df352fe997e02a61a51c806976310c3595824caf375b5a897a0f4"


def normalized(text):
    return " ".join(text.casefold().split())


def load(include_validation=False):
    with SOURCE.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != SHA256:
            raise ValueError("fit.jsonl differs from the reference dataset")
    documents, pairs, y, lines, ids = [], [], [], [], {}

    def index(text):
        key = normalized(text)
        if key not in ids:
            ids[key] = len(documents)
            documents.append(text)
        return ids[key]

    with SOURCE.open(encoding="utf8") as source:
        for line, raw in enumerate(source, 1):
            r = json.loads(raw)
            if r["split"] == "validation" and not include_validation:
                continue
            cv = index(r["cv_text"])
            jd = index(r["jd_text"])
            pairs.append((cv, jd))
            y.append(LABELS.index(r["fit"]))
            lines.append((line, r["split"]))
    train = np.array([i for i, (_, s) in enumerate(lines) if s == "train"])
    val = np.array(
        [i for i, (_, s) in enumerate(lines) if s == "validation"], dtype=int
    )
    cv, jd = np.array(pairs).T
    assert len(train) == 6294 and len(val) == (1693 if include_validation else 0)
    assert not set(cv[train]).intersection(cv[val]) and len(pairs) == len(set(pairs))
    return documents, np.array(pairs), np.array(y), lines, train, val


def comparison(pairs, train, val, truth):
    # Same order as ai-sidecar/scripts/evaluate_fit.py, with no torch/peft imports.
    cv, jd = pairs.T
    monitored = Random(42).sample(val.tolist(), 128)
    excluded = set(cv[train]) | set(cv[monitored])
    jobs = set(jd[train])
    pool = [i for i in val.tolist() if cv[i] not in excluded]
    unseen = [i for i in pool if jd[i] not in jobs]
    rng = Random(2026)
    rows = unseen + rng.sample([i for i in pool if jd[i] in jobs], 128 - len(unseen))
    rng.shuffle(rows)
    cpu = json.loads((REFERENCE / "cpu-reference-1850.json").read_text())
    gpu = json.loads((REFERENCE / "comparison-t4-1850-2200.json").read_text())
    assert cpu["data_sha256"] == SHA256 and cpu["step"] == 1850
    assert ["ABC"[y] for y in truth[rows]] == cpu["truth"] == gpu["truth"]
    assert cpu["prompt_sha256"] == gpu["prompt_sha256"]
    predictions = {
        "1850_cpu": cpu["predictions"],
        "1850_t4": gpu["scores"]["1850"]["predictions"],
    }
    return np.array(rows), {
        k: np.array(["ABC".index(l) for l in v]) for k, v in predictions.items()
    }
