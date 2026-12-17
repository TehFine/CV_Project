"""Use the same immutable model snapshots for setup, verification and serving."""

import os
from pathlib import Path

CACHE_DIR = Path(os.environ.get("NEXCV_MODEL_CACHE") or Path(__file__).parent / "models_cache")
EMBEDDING = "sentence-transformers/all-MiniLM-L6-v2"
NER = "yashpwr/resume-ner-bert-v2"
REVISIONS = {
    EMBEDDING: "1110a243fdf4706b3f48f1d95db1a4f5529b4d41",
    NER: "186f1b11610c13849e73ad9432a3e4d6ba6c2db6",
}


def snapshot(model: str, *, download: bool = False) -> str:
    from huggingface_hub import snapshot_download

    return snapshot_download(
        model,
        revision=REVISIONS[model],
        cache_dir=str(CACHE_DIR),
        local_files_only=not download,
        allow_patterns=["*.json", "model.safetensors", "vocab.txt", "tokenizer.model"],
        ignore_patterns=["onnx/*", "openvino/*"],
    )
