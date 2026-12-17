"""Populate the model cache explicitly before starting offline services."""

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from model_sources import QWEN, REVISIONS, snapshot

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--without-fit", action="store_true", help="Skip the 3 GB Qwen base model.")
    args = parser.parse_args()
    for name in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"):
        os.environ.pop(name, None)
    for model in REVISIONS:
        if args.without_fit and model == QWEN:
            continue
        location = snapshot(model, download=True)
        print(f"Đã tải {model} vào {location}")
