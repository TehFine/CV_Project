"""Suy luận CPU cho bộ phân loại mức độ phù hợp giữa CV và JD."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import torch
from peft import PeftModel, get_peft_model_state_dict
from safetensors.torch import load_file
from torch import nn
from torch.nn import functional as F
from transformers import AutoModelForCausalLM, AutoTokenizer

from model_sources import FIT_ARCHIVE, FIT_STEP, QWEN, snapshot

ARCHIVE_SHA256 = "0705affc3a6688e002a821d910426b2602305e0935a683cdc61a131b9eab5288"
BASE_SHA256 = {
    "config.json": "98d2ff8cc47488d08a2b0b3acf4eb99ef210779b42bd48605f6b8e36acdbf670",
    "model.safetensors": "dd924a11b4c220f385b51ffa522daea7c9f3d850e31b162bb5661df483c6d3ee",
}
CODES = {"No Fit": "A", "Potential Fit": "B", "Good Fit": "C"}


def verify_sha256(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"Sai SHA-256 của {path.name}.")


def unpack_adapter(folder):
    # Read only the fixed inference files from the verified training archive.
    verify_sha256(FIT_ARCHIVE, ARCHIVE_SHA256)
    with ZipFile(FIT_ARCHIVE) as archive:
        for name in ("adapter_model.safetensors", "adapter_config.json", "run_config.json",
                     "tokenizer.json", "tokenizer_config.json", "chat_template.jinja"):
            (folder / name).write_bytes(archive.read(name))


class FitTokens:
    """Same chat prompt, length budget, label and EOS as the fit notebook."""

    def __init__(self, tok, config):
        self.tok = tok
        self.system = config["system_prompt"]
        self.limit = config["max_tokens"]
        self.budget = self.limit - len(self.prompt("", "")) - 48
        if self.budget < 128:
            raise ValueError(f"Cần ít nhất {self.limit - self.budget + 128} token cho prompt này.")
        ids = [tok.encode(c, add_special_tokens=False) for c in CODES.values()]
        if any(len(i) != 1 for i in ids) or tok.eos_token_id is None:
            raise ValueError("Tokenizer phải mã hóa A, B, C thành từng token riêng và có EOS.")
        self.classes = [i[0] for i in ids]

    def prompt(self, cv, jd):
        messages = [
            {"role": "system", "content": self.system},
            {"role": "user", "content": f"CV:\n{cv}\n\nMô tả công việc:\n{jd}"},
        ]
        return self.tok.apply_chat_template(
            messages, tokenize=True, add_generation_prompt=True, return_dict=False
        )

    def excerpt(self, text, ids, limit):
        if len(ids) <= limit:
            return text
        tail = limit // 4
        first = self.tok.decode(ids[: limit - tail])
        return first + "\n[...]\n" + (self.tok.decode(ids[-tail:]) if tail else "")

    def encode_text(self, cv, jd):
        cv, jd = cv.strip(), jd.strip()
        if not cv or not jd:
            raise ValueError("Cần cả nội dung CV và mô tả công việc.")
        cv_tokens = self.tok.encode(cv, add_special_tokens=False)
        jd_tokens = self.tok.encode(jd, add_special_tokens=False)
        truncated = len(cv_tokens) + len(jd_tokens) > self.budget
        if truncated:
            jd_limit = min(len(jd_tokens), self.budget * 2 // 5)
            cv_limit = min(len(cv_tokens), self.budget - jd_limit)
            jd_limit = min(len(jd_tokens), self.budget - cv_limit)
            cv = self.excerpt(cv, cv_tokens, cv_limit)
            jd = self.excerpt(jd, jd_tokens, jd_limit)
        ids = self.prompt(cv, jd)
        if len(ids) + 2 > self.limit:
            raise ValueError("Đầu vào sau rút gọn vẫn vượt giới hạn token.")
        return ids, truncated


def load_encoder(adapter):
    config = json.loads((adapter / "run_config.json").read_text(encoding="utf-8"))
    if config["task"] != "fit" or config["base_model"] != QWEN:
        raise ValueError("Cấu hình adapter không đúng với tác vụ phân loại CV–JD.")
    tokenizer = AutoTokenizer.from_pretrained(adapter, local_files_only=True)
    return FitTokens(tokenizer, config)


class FrozenLinear(nn.Linear):
    """Store the original BF16 weights, multiply in FP32 on AVX2 CPUs."""

    def __init__(self, layer):
        super().__init__(
            layer.in_features, layer.out_features, bias=layer.bias is not None, device="meta"
        )
        self.weight, self.bias = layer.weight, layer.bias

    def forward(self, x):
        bias = self.bias.float() if self.bias is not None else None
        return F.linear(x.float(), self.weight.float(), bias)


def last_logits(model, ids):
    # Only the last position of the prompt predicts the A/B/C token.
    base = model.get_base_model()
    inputs = torch.tensor([ids], dtype=torch.long)
    hidden = base.model(input_ids=inputs, use_cache=False).last_hidden_state[0, -1:]
    return base.lm_head(hidden.to(base.lm_head.weight.dtype)).float()[0]


def load_model(adapter):
    base_dir = Path(snapshot(QWEN))
    for name, expected in BASE_SHA256.items():
        verify_sha256(base_dir / name, expected)
    base = AutoModelForCausalLM.from_pretrained(
        base_dir, local_files_only=True, dtype=torch.bfloat16, attn_implementation="sdpa"
    )
    base.config.use_cache = False
    model = PeftModel.from_pretrained(base, adapter, is_trainable=False, local_files_only=True)
    saved = load_file(adapter / "adapter_model.safetensors")
    current = get_peft_model_state_dict(model, save_embedding_layers=False)
    if current.keys() != saved.keys() or any(
        not torch.equal(current[k], v) or not v.isfinite().all() for k, v in saved.items()
    ):
        raise ValueError("Trọng số nạp vào không trùng với adapter đã lưu.")
    for name, layer in list(base.model.named_modules()):
        if type(layer) is nn.Linear and not layer.weight.requires_grad:
            base.model.set_submodule(name, FrozenLinear(layer))
    return model.eval()


class Classifier:
    """Nạp một lần và dùng lại cho nhiều cặp CV và JD."""

    def __init__(self):
        with TemporaryDirectory(prefix="nexcv-fit-") as folder:
            adapter = Path(folder)
            unpack_adapter(adapter)
            self.encoder = load_encoder(adapter)
            self.model = load_model(adapter)

    @torch.inference_mode()
    def predict(self, cv_text, jd_text):
        ids, truncated = self.encoder.encode_text(cv_text, jd_text)
        scores = last_logits(self.model, ids)[self.encoder.classes]
        if not scores.isfinite().all():
            raise ArithmeticError("Giá trị đầu ra không hữu hạn.")
        return {
            "label": list(CODES.values())[scores.argmax().item()],
            "checkpoint": FIT_STEP,
            "truncated": truncated,
        }
