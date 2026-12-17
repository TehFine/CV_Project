"""Prepare the public CV–JD labels for the notebook's fit task."""

import argparse
import csv
import hashlib
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LABELS = {"No Fit", "Potential Fit", "Good Fit"}


def digest(text):
    normalized = " ".join(text.casefold().split())
    return hashlib.sha256(normalized.encode("utf-8")).digest()


def prepare(source, output):
    pairs = {}
    conflicting = set()
    source_count = 0
    for filename in ("train.csv", "test.csv"):
        path = source / filename
        with path.open(encoding="utf-8-sig", newline="") as handle:
            for line_number, row in enumerate(csv.DictReader(handle), start=2):
                source_count += 1
                cv = row["resume_text"].strip()
                jd = row["job_description_text"].strip()
                label = row["label"].strip()
                if not cv or not jd or label not in LABELS:
                    raise ValueError(f"{path.name}:{line_number}: invalid CV, JD, or fit label")
                cv_id = digest(cv)
                key = (cv_id, digest(jd))
                if key in pairs:
                    if pairs[key]["fit"] != label:
                        conflicting.add(key)
                    continue

                # Split by normalized CV, so a CV paired with several jobs stays in one split.
                bucket = int.from_bytes(cv_id[:8], "big") % 100
                pairs[key] = {
                    "split": "validation" if bucket < 20 else "train",
                    "cv_text": cv,
                    "jd_text": jd,
                    "fit": label,
                }

    counts = Counter((row["split"], row["fit"]) for key, row in pairs.items() if key not in conflicting)
    for split in ("train", "validation"):
        if any(not counts[split, label] for label in LABELS):
            raise ValueError(f"{split} does not contain all fit labels")

    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".part")
    with temporary.open("w", encoding="utf-8") as handle:
        for key, row in pairs.items():
            if key not in conflicting:
                handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    temporary.replace(output)

    print(f"Source rows: {source_count} | repeated pairs: {source_count - len(pairs)}")
    print(f"Unique pairs with conflicting labels removed: {len(conflicting)}")
    for split in ("train", "validation"):
        distribution = {label: counts[split, label] for label in sorted(LABELS)}
        print(f"{split}: {sum(distribution.values())} {distribution}")
    print(f"JSONL: {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT / "data/cv-jd")
    parser.add_argument("--output", type=Path, default=ROOT / "data/cv-jd/fit.jsonl")
    args = parser.parse_args()
    prepare(args.source, args.output)
