"""Contract, tokenizer and recorded metrics, without downloading the Qwen base."""

import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

import torch
from fastapi.testclient import TestClient

import main
from fit_classifier import Classifier, load_encoder, unpack_adapter, verify_sha256
from model_sources import FIT_STEP, QWEN, REVISIONS
from scripts.evaluate_fit import DATA_HASH, PROMPT_HASH, metrics


class FitApiTests(TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.body = {"cv_text": "Built Python APIs", "jd_text": "Lập trình viên Python"}
        overrides = patch.multiple(main, fit_status="ready", fit_classifier=None)
        overrides.start()
        self.addCleanup(overrides.stop)

    def test_lazy_load_once_and_return_only_the_fit_result(self):
        with patch("fit_classifier.Classifier") as factory:
            predict = factory.return_value.predict
            expected = {"label": "B", "checkpoint": 1850, "truncated": True}
            predict.return_value = dict(expected, private="hidden")
            self.assertEqual(self.client.get("/health").json()["fit_model"], "ready")
            factory.assert_not_called()
            for _ in range(2):
                response = self.client.post("/fit", json=self.body)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), expected)
            factory.assert_called_once_with()
            predict.assert_called_with(self.body["cv_text"], self.body["jd_text"])
            health = self.client.get("/health").json()
            self.assertEqual(health["fit_model"], "loaded")
            self.assertEqual(health["fit_checkpoint"], 1850)

    def test_missing_or_blank_fields_never_start_inference(self):
        with patch.object(main, "predict_fit") as predict:
            for name in self.body:
                body = self.body.copy()
                del body[name]
                self.assertEqual(self.client.post("/fit", json=body).status_code, 422)
                body[name] = "   "
                self.assertEqual(self.client.post("/fit", json=body).status_code, 400)
            predict.assert_not_called()

    def test_busy_missing_or_corrupt_checkpoint_cannot_be_a_fit_label(self):
        with patch.object(main, "fit_lock") as lock:
            lock.locked.return_value = True
            self.assertEqual(self.client.post("/fit", json=self.body).status_code, 503)
        with patch.object(main, "fit_status", "unavailable"):
            self.assertEqual(self.client.post("/fit", json=self.body).status_code, 503)
        with patch("fit_classifier.Classifier", side_effect=ValueError("private")):
            response = self.client.post("/fit", json=self.body)
            self.assertEqual(response.status_code, 500)
            self.assertNotIn("private", response.text)
            self.assertEqual(self.client.get("/health").json()["fit_model"], "error")
            self.assertEqual(self.client.post("/fit", json=self.body).status_code, 503)


class CheckpointTests(TestCase):
    @classmethod
    def setUpClass(cls):
        with TemporaryDirectory() as folder:
            adapter = Path(folder)
            unpack_adapter(adapter)
            cls.encoder = load_encoder(adapter)
            weights = (adapter / "adapter_model.safetensors").read_bytes()
            cls.weights_hash = hashlib.sha256(weights).hexdigest()

    def test_uses_original_chat_template_and_head_tail_budget(self):
        enc = self.encoder
        self.assertEqual(enc.limit, 1536)
        self.assertEqual([enc.tok.decode([t]) for t in enc.classes], ["A", "B", "C"])
        cv, jd = "Backend engineer", "Xây dựng dịch vụ Python"
        ids, short = enc.encode_text(cv, jd)
        self.assertFalse(short)
        self.assertIn(f"CV:\n{cv}\n\nMô tả công việc:\n{jd}", enc.tok.decode(ids))
        ids, short = enc.encode_text("CVSTART " + "API " * 3000 + "CVEND",
                                     "JDSTART " + "Java " * 3000 + "JDEND")
        self.assertTrue(short)
        self.assertLessEqual(len(ids) + 2, enc.limit)
        text = enc.tok.decode(ids)
        self.assertEqual(text.count("[...]"), 2)
        for part in ("CVSTART", "CVEND", "JDSTART", "JDEND"):
            self.assertIn(part, text)
        with self.assertRaises(ValueError):
            enc.encode_text(" ", jd)

    def test_only_finite_class_logits_count(self):
        with patch("fit_classifier.load_model", return_value=Mock()):
            model = Classifier()
        scores = torch.zeros(max(model.encoder.classes) + 1)
        scores[0] = 1000
        with patch("fit_classifier.last_logits", return_value=scores):
            for token, label in zip(model.encoder.classes, "ABC", strict=True):
                scores[token] = 1
                self.assertEqual(model.predict("CV", "JD")["label"], label)
                scores[token] = 0
            scores[token] = float("nan")
            with self.assertRaises(ArithmeticError):
                model.predict("CV", "JD")

    def test_rejects_corrupt_weights(self):
        with self.assertRaises(ValueError):
            verify_sha256(Path(__file__), "0" * 64)

    def test_recorded_metrics_and_checkpoint_selection(self):
        reports = Path(__file__).resolve().parents[2] / "evaluation" / "fit"
        cpu = json.loads((reports / "cpu-reference-1850.json").read_text())
        t4 = json.loads((reports / "comparison-t4-1850-2200.json").read_text())
        self.assertEqual(cpu["base_revision"], REVISIONS[QWEN])
        self.assertEqual(cpu["weights_sha256"], self.weights_hash)
        self.assertEqual(cpu["data_sha256"], DATA_HASH)
        self.assertEqual(cpu["truth"], t4["truth"])
        self.assertEqual(len(cpu["truth"]), 128)
        for results in (cpu, t4):
            self.assertEqual(results["prompt_sha256"], PROMPT_HASH)
        self.assertEqual(cpu["metrics"], metrics(cpu["truth"], cpu["predictions"]))
        for score in t4["scores"].values():
            actual = metrics(t4["truth"], score["predictions"])
            for key in ("correct", "accuracy", "macro_f1", "matrix_ABC", "recall"):
                self.assertEqual(score[key], actual[key])
        best = max(t4["scores"], key=lambda step: t4["scores"][step]["accuracy"])
        self.assertEqual(int(best), FIT_STEP)
        self.assertEqual(t4["scores"][best]["sha256"], self.weights_hash)
