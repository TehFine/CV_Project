"""Populate the model cache explicitly before starting offline services."""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from model_sources import REVISIONS, snapshot

if __name__ == "__main__":
    for name in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"):
        os.environ.pop(name, None)
    for model in REVISIONS:
        location = snapshot(model, download=True)
        print(f"Đã tải {model} vào {location}")
