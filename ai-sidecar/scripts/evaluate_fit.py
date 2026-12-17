"""Đo độ chính xác của adapter đã đóng gói trên từng tập cố định."""
import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

os.environ["HF_HUB_OFFLINE"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import torch
from fit_classifier import CODES, Classifier, FIT_STEP, load_encoder, unpack_adapter

DATA_HASH = "1b611c514e5df352fe997e02a61a51c806976310c3595824caf375b5a897a0f4"
PROMPT_HASH = "6cb5a688f676393fa019167fe66cd9ce52b077b57c93acf51c49ab18455fa77b"


def normalized_id(text):
    return hashlib.sha256(" ".join(text.casefold().split()).encode()).digest()


def select_rows(path):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != DATA_HASH:
            raise ValueError("Dữ liệu khác bản fit.jsonl dùng để đánh giá.")
    train_cvs, train_jds, candidates = set(), set(), []
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train":
                train_cvs.add(normalized_id(row["cv_text"]))
                train_jds.add(normalized_id(row["jd_text"]))
            else:
                candidates.append(row)
    monitored = Random(42).sample(candidates, 128)
    excluded = train_cvs | {normalized_id(r["cv_text"]) for r in monitored}
    pool = [r for r in candidates if normalized_id(r["cv_text"]) not in excluded]
    unseen = [r for r in pool if normalized_id(r["jd_text"]) not in train_jds]
    seen = [r for r in pool if normalized_id(r["jd_text"]) in train_jds]
    generator = Random(2026)
    rows = unseen + generator.sample(seen, 128 - len(unseen))
    generator.shuffle(rows)
    return rows, {
        "split": "comparison",
        "pairs": len(rows),
        "distinct_cvs": len({normalized_id(r["cv_text"]) for r in rows}),
        "distinct_jobs": len({normalized_id(r["jd_text"]) for r in rows}),
        "unseen_job_pairs": sum(normalized_id(r["jd_text"]) not in train_jds for r in rows),
    }


def metrics(truth, predictions):
    labels = list(CODES.values())
    matrix = [[0] * len(labels) for _ in labels]
    for target, prediction in zip(truth, predictions, strict=True):
        matrix[labels.index(target)][labels.index(prediction)] += 1
    correct = sum(matrix[i][i] for i in range(len(labels)))
    counts = list(map(sum, matrix))
    f1, recall = [], {}
    for i, code in enumerate(labels):
        if not counts[i]:
            continue
        predicted = sum(row[i] for row in matrix)
        f1.append(2 * matrix[i][i] / (counts[i] + predicted))
        recall[code] = matrix[i][i] / counts[i]
    return {
        "correct": correct,
        "accuracy": correct / sum(counts),
        "macro_f1": sum(f1) / len(f1),
        "recall": recall,
        "matrix_ABC": matrix,
        "majority_correct": max(counts),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="Tệp fit.jsonl gốc")
    parser.add_argument("--inputs-only", action="store_true", help="Chỉ đối chiếu token đầu vào.")
    args = parser.parse_args()
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    torch.set_num_interop_threads(1)
    torch.manual_seed(42)
    rows, info = select_rows(args.data)
    with TemporaryDirectory() as tmp:
        unpack_adapter(Path(tmp))
        encoder = load_encoder(Path(tmp))
    prompts = [encoder.encode_text(r["cv_text"], r["jd_text"])[0] for r in rows]
    checksum = hashlib.sha256(json.dumps(prompts).encode()).hexdigest()
    if checksum != PROMPT_HASH:
        raise ValueError("Chuỗi token khác lần đo tham chiếu.")
    info.update(checkpoint=FIT_STEP, prompt_sha256=checksum)
    if args.inputs_only:
        print(json.dumps(info, indent=2))
        return
    model = Classifier()
    predictions = []
    for i, row in enumerate(rows, 1):
        predictions.append(model.predict(row["cv_text"], row["jd_text"])["label"])
        print(f"{i}/{len(rows)}", file=sys.stderr, flush=True)
    scores = metrics([CODES[r["fit"]] for r in rows], predictions)
    print(json.dumps({**info, **scores}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
