"""Use the same immutable model snapshots for setup, verification and serving."""

import os
from pathlib import Path

CACHE_DIR = Path(os.environ.get("NEXCV_MODEL_CACHE") or Path(__file__).parent / "models_cache")
EMBEDDING = "sentence-transformers/all-MiniLM-L6-v2"
NER = "yashpwr/resume-ner-bert-v2"
QWEN = "Qwen/Qwen2.5-1.5B-Instruct"
FIT_STEP = 1850
FIT_ARCHIVE = Path(__file__).parent / "checkpoints" / f"fit-{FIT_STEP}" / f"adapter-step-{FIT_STEP}.zip"
REVISIONS = {
    EMBEDDING: "1110a243fdf4706b3f48f1d95db1a4f5529b4d41",
    NER: "186f1b11610c13849e73ad9432a3e4d6ba6c2db6",
    QWEN: "989aa7980e4cf806f80c7fef2b1adb7bc71aa306",
}


def snapshot(model: str, *, download: bool = False) -> str:
    from huggingface_hub import snapshot_download

    # Share the training cache for Qwen unless an explicit service cache is set.
    cache = (os.getenv("NEXCV_MODEL_CACHE") or None) if model == QWEN else str(CACHE_DIR)
    files = (["config.json", "model.safetensors"] if model == QWEN else
             ["*.json", "model.safetensors", "vocab.txt", "tokenizer.model"])
    return snapshot_download(
        model,
        revision=REVISIONS[model],
        cache_dir=cache,
        local_files_only=not download,
        allow_patterns=files,
        ignore_patterns=["onnx/*", "openvino/*"],
    )
