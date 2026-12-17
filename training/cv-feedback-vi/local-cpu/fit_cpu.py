"""Local CPU LoRA for the Qwen2.5-1.5B-Instruct CV/JD fit adapter."""

import argparse
import fcntl
import hashlib
import json
import math
import os
import random
import resource
import tempfile
import time
from collections import Counter
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import torch
from peft import PeftModel, get_peft_model_state_dict
from safetensors.torch import load_file
from torch import nn
from torch.nn import functional as F
from transformers import AutoModelForCausalLM, AutoTokenizer

ROOT = Path(__file__).resolve().parents[1]
BASE = "Qwen/Qwen2.5-1.5B-Instruct"
REVISION = "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"
HUB = Path(os.getenv("HF_HUB_CACHE", Path.home() / ".cache/huggingface/hub"))
MODEL_DIR = HUB / "models--Qwen--Qwen2.5-1.5B-Instruct" / "snapshots" / REVISION
INITIAL = Path.home() / "Downloads/cv-feedback-vi-adapter(1)"
CODES = {"No Fit": "A", "Potential Fit": "B", "Good Fit": "C"}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


class FitData:
    """Keep line offsets in RAM. Read only the selected CV/JD pairs."""

    def __init__(self, path):
        self.path = path
        self.offsets = {"train": [], "validation": []}
        sha = hashlib.sha256()
        with path.open("rb") as f:
            pos = 0
            for line, raw in enumerate(f, 1):
                sha.update(raw)
                row = json.loads(raw)
                split = row.get("split")
                if (
                    split not in self.offsets
                    or row.get("fit") not in CODES
                    or not row.get("cv_text")
                    or not row.get("jd_text")
                ):
                    raise ValueError(f"Dữ liệu fit không hợp lệ ở dòng {line}")
                self.offsets[split].append(pos)
                pos += len(raw)
        if not all(self.offsets.values()):
            raise ValueError("Cần cả hai tập train và validation.")
        self.sha = sha.hexdigest()

    def read(self, offset):
        with self.path.open("rb") as f:
            f.seek(offset)
            return json.loads(f.readline())

    def train_offsets(self, seed, position):
        offsets = self.offsets["train"]
        epoch, skip = divmod(position, len(offsets))
        while True:
            order = offsets.copy()
            random.Random(seed + epoch).shuffle(order)
            yield from order[skip:]
            epoch, skip = epoch + 1, 0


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

    def encode(self, row):
        cv, jd = row["cv_text"], row["jd_text"]
        a = self.tok.encode(cv, add_special_tokens=False)
        b = self.tok.encode(jd, add_special_tokens=False)
        if len(a) + len(b) > self.budget:
            j = min(len(b), self.budget * 2 // 5)
            c = min(len(a), self.budget - j)
            j = min(len(b), self.budget - c)
            cv, jd = self.excerpt(cv, a, c), self.excerpt(jd, b, j)
        ids = self.prompt(cv, jd)
        if len(ids) + 2 > self.limit:
            raise ValueError("Đầu vào sau rút gọn vẫn vượt giới hạn token.")
        return ids, list(CODES).index(row["fit"])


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


def load_model(base_dir, source, training):
    base = AutoModelForCausalLM.from_pretrained(
        base_dir, local_files_only=True, dtype=torch.bfloat16, attn_implementation="sdpa"
    )
    base.config.use_cache = False
    model = PeftModel.from_pretrained(base, source, is_trainable=training, local_files_only=True)
    saved = load_file(source / "adapter_model.safetensors")
    current = get_peft_model_state_dict(model, save_embedding_layers=False)
    if current.keys() != saved.keys() or any(
        not torch.equal(current[k], v) or not v.isfinite().all() for k, v in saved.items()
    ):
        raise ValueError("Trọng số nạp vào không trùng với adapter gốc.")
    # Do not materialize all 1.54B weights as FP32 at once. Only change the
    # frozen projections inside the transformer. PEFT's A/B matrices stay FP32.
    for name, layer in list(base.model.named_modules()):
        if type(layer) is nn.Linear and not layer.weight.requires_grad:
            base.model.set_submodule(name, FrozenLinear(layer))
    if training:
        params = [p for p in model.parameters() if p.requires_grad]
        if not params or sum(p.numel() for p in params) != sum(v.numel() for v in saved.values()):
            raise ValueError("Số tham số đang train khác số tham số LoRA.")
        base.activation_checkpointing_enable(
            activation_checkpointing_kwargs={"use_reentrant": False}
        )
    model.train(training)
    return model


def last_logits(model, ids, count):
    # With one unpadded causal example the prompt and preceding answer token
    # determine both supervised positions. Avoid [seq_len, 151936] logits.
    base = model.get_base_model()
    x = torch.tensor([ids], dtype=torch.long)
    h = base.model(input_ids=x, use_cache=False).last_hidden_state[0, -count:]
    return base.lm_head(h.to(base.lm_head.weight.dtype)).float()


def train_loss(model, encoder, prompt, label):
    answer = encoder.classes[label]
    logits = last_logits(model, prompt + [answer], 2)
    return F.cross_entropy(logits, torch.tensor([answer, encoder.tok.eos_token_id]))


def peak_gib():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**2


def latest_checkpoint(output):
    candidates = []
    for p in output.glob("checkpoint-*"):
        step = p.name.removeprefix("checkpoint-")
        if p.is_dir() and step.isdecimal():
            candidates.append((int(step), p))
    return max(candidates, default=(0, None), key=lambda pair: pair[0])


def save_checkpoint(output, step, model, optimizer, encoder, config, settings):
    dest = output / f"checkpoint-{step:06d}"
    if dest.exists():
        raise FileExistsError(dest)
    with tempfile.TemporaryDirectory(dir=output, prefix=".saving-") as temp:
        stage = Path(temp) / "checkpoint"
        adapter = stage / "adapter"
        model.save_pretrained(adapter, safe_serialization=True, save_embedding_layers=False)
        encoder.tok.save_pretrained(adapter)
        write_json(adapter / "run_config.json", {**config, "local_steps": step})
        write_json(stage / "settings.json", settings)
        torch.save(
            {
                "step": step,
                "optimizer": optimizer.state_dict(),
                "rng": torch.get_rng_state(),
                "adapter_sha256": digest(adapter / "adapter_model.safetensors"),
            },
            stage / "state.pt",
        )
        stage.rename(dest)
    print(f"Đã lưu {dest}")


def train(args, data, encoder, model, config, settings, checkpoint, previous_step):
    params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(params, lr=config["learning_rate"], weight_decay=0)
    if checkpoint:
        state = torch.load(checkpoint / "state.pt", map_location="cpu", weights_only=True)
        if state["step"] != previous_step or state["adapter_sha256"] != digest(
            checkpoint / "adapter/adapter_model.safetensors"
        ):
            raise ValueError("Trạng thái optimizer và adapter không cùng checkpoint.")
        optimizer.load_state_dict(state["optimizer"])
        torch.set_rng_state(state["rng"])
    n = settings["accumulation"]
    order = data.train_offsets(config["seed"], previous_step * n)
    first = previous_step + 1
    end = previous_step + args.steps
    print(f"CPU {args.threads} luồng, {len(params)} tensor LoRA, bước cục bộ {first}–{end}.")
    for step in range(first, end + 1):
        start = time.perf_counter()
        optimizer.zero_grad(set_to_none=True)
        avg_loss = 0.0
        for i in range(n):
            t = time.perf_counter()
            prompt, label = encoder.encode(data.read(next(order)))
            loss = train_loss(model, encoder, prompt, label)
            if not torch.isfinite(loss):
                raise ArithmeticError("Loss không hữu hạn, dừng trước khi cập nhật.")
            (loss / n).backward()
            avg_loss += loss.item() / n
            print(f"  Mẫu {i + 1}/{n}, {len(prompt) + 2} token, {time.perf_counter() - t:.1f} s")
        if any(p.grad is None for p in params):
            raise ArithmeticError("Có tensor LoRA không nhận được gradient.")
        norm = nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        optimizer.step()
        if not all(p.isfinite().all() for p in params):
            raise ArithmeticError("Trọng số không hữu hạn, giữ nguyên checkpoint trước.")
        elapsed = time.perf_counter() - start
        print(
            f"Bước {step}  loss={avg_loss:.5f}  grad={norm.item():.4f}  "
            f"{elapsed:.1f} s  RSS đỉnh={peak_gib():.2f} GiB"
        )
        if step % args.save_every == 0 or step == end:
            save_checkpoint(args.out, step, model, optimizer, encoder, config, settings)


@torch.inference_mode()
def evaluate(args, data, encoder, model, config):
    offsets = data.offsets["validation"]
    chosen = random.Random(config["seed"]).sample(offsets, min(args.limit, len(offsets)))
    pairs = Counter()
    start = time.perf_counter()
    for i, offset in enumerate(chosen, 1):
        prompt, label = encoder.encode(data.read(offset))
        scores = last_logits(model, prompt, 1)[0, encoder.classes]
        if not scores.isfinite().all():
            raise ArithmeticError("Logits không hữu hạn.")
        pairs[label, scores.argmax().item()] += 1
        print(f"Validation {i}/{len(chosen)}  {time.perf_counter() - start:.1f} s")
    correct = sum(pairs[k, k] for k in range(3))
    f1 = []
    print("Nhãn thực và số dự đoán theo thứ tự A, B, C")
    for k, name in enumerate(CODES.values()):
        row = [pairs[k, j] for j in range(3)]
        print(name, row)
        if sum(row):
            f1.append(2 * pairs[k, k] / (sum(row) + sum(pairs[j, k] for j in range(3))))
    print(
        f"Accuracy={correct / len(chosen):.4f}  macro-F1={sum(f1) / len(f1):.4f}  "
        f"RSS đỉnh={peak_gib():.2f} GiB"
    )


def run(args):
    # Allow comparing a specific adapter against the latest local checkpoint.
    if args.action == "eval" and args.adapter:
        step, checkpoint = 0, None
    else:
        step, checkpoint = latest_checkpoint(args.out)
    if checkpoint and args.adapter:
        raise ValueError("Thư mục đã có checkpoint. Bỏ --adapter để tiếp tục hoặc đổi --out.")
    source = checkpoint / "adapter" if checkpoint else (args.adapter or INITIAL)
    config = read_json(source / "run_config.json")
    adapter = read_json(source / "adapter_config.json")
    if (
        config["base_model"] != BASE
        or config["task"] != "fit"
        or adapter["base_model_name_or_path"] != BASE
        or adapter["peft_type"] != "LORA"
    ):
        raise ValueError("Cần adapter LoRA Qwen2.5-1.5B-Instruct cho tác vụ fit.")
    if args.max_tokens is not None:
        config["max_tokens"] = args.max_tokens
    if config["max_tokens"] > 1536:
        raise ValueError("Bản chạy CPU này đã thử với tối đa 1536 token.")
    if args.lr is not None:
        config["learning_rate"] = args.lr
    training = args.action == "train"
    if not math.isfinite(config["learning_rate"]) or config["learning_rate"] <= 0:
        raise ValueError("Learning rate phải là một số dương hữu hạn.")
    print(f"Nguồn {source}\nGiới hạn {config['max_tokens']} token")
    data = FitData(args.data)
    previous = read_json(checkpoint / "settings.json") if checkpoint else {}
    settings = {
        "model_sha256": digest(args.base / "model.safetensors"),
        "data_sha256": data.sha,
        "max_tokens": config["max_tokens"],
        "system_prompt": config["system_prompt"],
        "seed": config["seed"],
        "lr": config["learning_rate"],
        "accumulation": args.accumulation or previous.get("accumulation", 4),
    }
    if checkpoint and settings != previous:
        raise ValueError("Dữ liệu hoặc cấu hình đã đổi. Dùng --out mới và --adapter nếu cần.")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    torch.manual_seed(config["seed"])
    tok = AutoTokenizer.from_pretrained(source, local_files_only=True)
    encoder = FitTokens(tok, config)
    model = load_model(args.base, source, training)
    if training:
        train(args, data, encoder, model, config, settings, checkpoint, step)
    else:
        evaluate(args, data, encoder, model, config)


def positive(text):
    n = int(text)
    if n < 1:
        raise argparse.ArgumentTypeError("Cần số nguyên dương.")
    return n


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("train", "eval"))
    parser.add_argument("--adapter", type=Path, help="Thư mục adapter cho đợt mới")
    parser.add_argument("--base", type=Path, default=MODEL_DIR)
    parser.add_argument("--out", type=Path, default=ROOT / "outputs/fit-cpu")
    parser.add_argument("--data", type=Path, default=ROOT / "data/cv-jd/fit.jsonl")
    parser.add_argument("--threads", type=positive, default=8)
    parser.add_argument("--max-tokens", type=positive)
    parser.add_argument("--steps", type=positive, default=1, help="Số bước train thêm")
    parser.add_argument("--accumulation", type=positive, help="Mẫu mỗi bước, mặc định 4")
    parser.add_argument("--lr", type=float, help="Mặc định lấy learning_rate của adapter")
    parser.add_argument("--save-every", type=positive, default=5)
    parser.add_argument("--limit", type=positive, default=8, help="Số mẫu validation khi eval")
    args = parser.parse_args()
    if args.action == "eval" and (args.lr is not None or args.accumulation is not None):
        parser.error("--lr và --accumulation chỉ dùng khi train.")
    if args.action == "train":
        args.out.mkdir(parents=True, exist_ok=True)
        with (args.out / ".train.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                parser.error("Đã có tiến trình train trong cùng thư mục.")
            run(args)
    else:
        run(args)


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError as exc:
        raise SystemExit(f"Thiếu tệp {exc.filename}. Xem các đường dẫn trong README.md.") from exc
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
