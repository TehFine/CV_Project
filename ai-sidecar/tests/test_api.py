from unittest import TestCase
from unittest.mock import patch, Mock
import numpy as np
from fastapi.testclient import TestClient
import main
from chunking import Chunk
from test_chunking import Tokenizer


class SidecarTests(TestCase):
    def setUp(self):
        client = TestClient(main.app)
        self.addCleanup(client.close)
        self.client = client
        self.cv = "Experience\nSoftware engineer\nEducation\nUniversity\nSkills\nReact and JavaScript"
        self.ner = Mock(tokenizer=Tokenizer(), return_value=[[]])
        self.model = Mock(tokenizer=Tokenizer(), max_seq_length=256)
        self.model.encode.return_value = np.array([[1., 0.], [0., 1.]])
        overrides = patch.multiple(main, embedding_model=self.model, ner_pipeline=self.ner)
        overrides.start()
        self.addCleanup(overrides.stop)

    def analyze(self, **params):
        response = self.client.post("/analyze", json={"cv_text": self.cv, "jd_text":"Python", **params})
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_unavailable(self):
        with patch.multiple(main, embedding_model=None, ner_pipeline=None):
            result = self.analyze()
            self.assertIsNone(result["semantic_score_100"])
            self.assertIsNone(result["skill_match_score"])
            self.assertEqual(result["ner_status"], "unavailable")
            self.assertEqual(self.client.get("/health").json()["status"], "degraded")

    def test_exceptions_not_neutral_scores(self):
        self.model.encode.side_effect = ValueError()
        self.ner.side_effect = RuntimeError()
        result = self.analyze()
        self.assertEqual(result["semantic_status"], "error")
        self.assertEqual(result["ner_status"], "error")
        self.assertIsNone(result["skill_match_score"])
        self.assertIsNone(result["semantic_score_100"])

    def test_zero_is_valid_and_java_is_not_javascript(self):
        result = self.analyze(required_skills=["Java"])
        self.assertEqual(result["skill_match_score"], 0)
        self.assertEqual(result["semantic_score_100"], 0)
        self.assertEqual(result["ner_status"], "success")

    def test_dotted_names_do_not_count_as_javascript(self):
        skills, score, missing = main.skill_match(
            "Node.js, PostgreSQL, C++, .NET", [], ["JavaScript", "SQL", "NodeJS", "C++", ".NET"],
            {"JavaScript": ["JS"], "nodejs": ["node.js"]},
        )
        self.assertEqual(set(skills), {"c++", ".net", "nodejs"})
        self.assertEqual(score, 60)
        self.assertEqual(missing, ["javascript", "sql"])

    def test_long_cv_and_jd_are_sampled_and_reported(self):
        self.cv = "experience " * 2800 + "\nKỹ năng\nKubernetes"
        self.ner.side_effect = lambda texts, **_: [[] for text in texts]
        self.model.encode.side_effect = lambda texts, **_: np.ones((len(texts), 1))
        result = self.analyze(jd_text="Cloud services " * 800, required_skills=["kubernetes"])
        self.assertTrue(result["processing"]["truncated"])
        self.assertGreater(result["processing"]["jd_chunks"], 1)
        self.assertEqual(result["skill_match_score"], 100)

    def test_single_model_and_skipped_statuses(self):
        with patch.object(main, "embedding_model", None):
            result = self.analyze(required_skills=["react"])
            self.assertEqual(result["skill_match_score"], 100)
            self.assertIsNone(result["semantic_score"])
        result = self.analyze(include_ner=False)
        self.assertEqual(result["ner_status"], "skipped")
        self.assertEqual(result["semantic_status"], "success")
        self.assertIsNone(result["skill_match_score"])

    def test_unknown_role_keeps_extracted_skills(self):
        start = self.cv.index("React")
        self.ner.return_value = [[{"start":start, "end":start+5, "entity_group":"Skills", "score":0.9}]]
        result = self.analyze(target_role="unknown")
        self.assertEqual(result["ner_status"], "skipped")
        self.assertIsNone(result["skill_match_score"])
        self.assertEqual(result["extracted_skills"], ["react"])

    def test_late_skills_aliases_and_duplicate_overlap(self):
        self.cv = "engineer " * 600 + "K8s"
        self.ner.side_effect = lambda texts, **_: [[] for text in texts]
        self.model.encode.side_effect = lambda texts, **_: np.ones((len(texts),1))
        result = self.analyze(required_skills=["kubernetes","k8s"],skill_aliases={"kubernetes":["k8s"]})
        self.assertEqual(result["skill_match_score"], 100)
        self.assertGreater(result["processing"]["ner_chunks"], 1)
        self.assertFalse(result["processing"]["truncated"])

    def test_overlap_artifacts_filtered(self):
        entity = {"start":0, "end":10, "entity_group":"Skills", "score":0.95}
        self.ner.return_value = [[entity,dict(entity,start=5)], [entity,dict(entity,end=4)]]
        skills, entities = main.extract_skills([Chunk("Kubernetes",1)]*2)
        self.assertEqual(skills, {"kubernetes"})
        self.assertEqual(len(entities), 1)

    def test_semantic_best_match_per_jd_weighted_by_unique_tokens(self):
        self.model.encode.return_value = np.array([[1,0,0],[0,1,0],[0,1,0],[0,0,1]])
        self.assertEqual(main.semantic_similarity(
            [Chunk("a",1),Chunk("b",1)], [Chunk("x",3),Chunk("y",1)]
        ), .75)

    def test_invalid_cv(self):
        self.assertEqual(self.client.post("/analyze", json={"cv_text":"abc"}).status_code, 400)
