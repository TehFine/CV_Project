"""Offline CPU tests using tiny models and synthetic CV identifiers."""

import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from itertools import islice
from pathlib import Path
from types import SimpleNamespace

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from safetensors.torch import load_file
from transformers import Qwen2Config, Qwen2ForCausalLM

from fit_cpu import FitData, FrozenLinear, latest_checkpoint, train, train_loss


class FitTests(unittest.TestCase):
    def test_training_order_resumes_across_epochs_without_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.jsonl"
            rows = [
                {
                    "split": "validation" if i == 3 else "train",
                    "fit": "Good Fit",
                    "cv_text": f"Ứng viên {i}",
                    "jd_text": "Dữ liệu kiểm thử",
                }
                for i in range(4)
            ]
            path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))
            data = FitData(path)
            sequence = list(islice(data.train_offsets(42, 0), 9))
            self.assertEqual(sequence[4:], list(islice(data.train_offsets(42, 4), 5)))
            self.assertEqual(set(sequence[:3]), set(data.offsets["train"]))
            self.assertTrue(all(data.read(p)["split"] == "train" for p in sequence))

    def test_only_finished_checkpoints_are_discovered(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".saving-incomplete").mkdir()
            self.assertEqual(latest_checkpoint(root), (0, None))
            for name in ("checkpoint-99", "checkpoint-100", "checkpoint-test"):
                (root / name).mkdir()
            self.assertEqual(latest_checkpoint(root), (100, root / "checkpoint-100"))

    def test_frozen_layer_keeps_fp32_input_gradient(self):
        base = torch.nn.Linear(16, 8, dtype=torch.bfloat16).requires_grad_(False)
        layer = FrozenLinear(base)
        x = torch.randn(4, 16, requires_grad=True)
        out = layer(x)
        expected = torch.nn.functional.linear(x, base.weight.float(), base.bias.float())
        torch.testing.assert_close(out, expected)
        out.sum().backward()
        torch.testing.assert_close(x.grad, base.weight.float().sum(0).expand_as(x))
        self.assertIsNone(base.weight.grad)

    @staticmethod
    def tiny_model(checkpoint=None, dropout=0.0):
        torch.manual_seed(42)
        cfg = Qwen2Config(
            vocab_size=96,
            hidden_size=32,
            intermediate_size=64,
            num_hidden_layers=2,
            num_attention_heads=4,
            num_key_value_heads=2,
            pad_token_id=0,
            bos_token_id=1,
            eos_token_id=2,
            use_cache=False,
        )
        base = Qwen2ForCausalLM(cfg)
        if checkpoint:
            return PeftModel.from_pretrained(
                base, checkpoint / "adapter", local_files_only=True, is_trainable=True
            )
        return get_peft_model(
            base,
            LoraConfig(
                r=4,
                lora_alpha=8,
                target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
                task_type="CAUSAL_LM",
                lora_dropout=dropout,
            ),
        )

    def test_two_logits_match_full_masked_training_loss_and_lora_gradient(self):
        model = self.tiny_model()
        encoder = SimpleNamespace(classes=[32, 33, 34], tok=SimpleNamespace(eos_token_id=2))
        prompt = [6, 5, 7, 8, 3, 9, 41]
        ids = torch.tensor([prompt + [33, 2]])
        labels = torch.tensor([[-100] * len(prompt) + [33, 2]])
        reference = model(input_ids=ids, labels=labels).loss
        reference.backward()
        params = [p for p in model.parameters() if p.requires_grad]
        gradients = [p.grad.clone() for p in params]
        model.zero_grad(set_to_none=True)
        small = train_loss(model, encoder, prompt, 1)
        small.backward()
        torch.testing.assert_close(small, reference)
        for param, expected in zip(params, gradients, strict=True):
            torch.testing.assert_close(param.grad, expected, rtol=1e-4, atol=1e-6)

    def test_resuming_with_dropout_matches_uninterrupted_training(self):
        data = SimpleNamespace(
            train_offsets=lambda seed, cursor: iter(range(cursor, 20)),
            read=lambda index: index,
        )
        encoder = SimpleNamespace(
            classes=[32, 33, 34],
            tok=SimpleNamespace(eos_token_id=2, save_pretrained=lambda path: None),
            encode=lambda index: ([6, 5, 8 + index, 41], index % 3),
        )
        config = {"seed": 42, "learning_rate": 0.0002}
        settings = {"accumulation": 2}

        def advance(directory, steps):
            directory.mkdir(exist_ok=True)
            step, checkpoint = latest_checkpoint(directory)
            args = SimpleNamespace(out=directory, threads=1, steps=steps, save_every=5)
            model = self.tiny_model(checkpoint, dropout=0.2)
            train(args, data, encoder, model, config, settings, checkpoint, step)
            return latest_checkpoint(directory)[1]

        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            direct = advance(Path(tmp) / "direct", 2)
            advance(Path(tmp) / "split", 1)
            split = advance(Path(tmp) / "split", 1)
            a, b = [load_file(p / "adapter/adapter_model.safetensors") for p in (direct, split)]
            self.assertTrue(all(torch.equal(a[k], b[k]) for k in a))
            self.assertEqual(a.keys(), b.keys())
            self.assertTrue(a)
            state = torch.load(split / "state.pt", weights_only=True)
            self.assertEqual(state["step"], 2)
            self.assertTrue(
                all(v["step"].item() == 2 for v in state["optimizer"]["state"].values())
            )


if __name__ == "__main__":
    unittest.main()
