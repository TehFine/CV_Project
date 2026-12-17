import re
from unittest import TestCase
from chunking import chunks, sample_sections


class Tokenizer:
    model_max_length = 512

    def num_special_tokens_to_add(self, pair):
        return 2

    def __call__(self, text, **kwargs):
        return {"offset_mapping": [match.span() for match in re.finditer(r"\S+", text)]}


class ChunkTests(TestCase):
    def test_all_tokens_retained_and_overlap_not_overweighted(self):
        text = " ".join("token" + str(i) for i in range(600))
        windows = chunks(text, Tokenizer(), 224)
        self.assertEqual(sum(c.tokens for c in windows), 600)
        self.assertEqual(windows[1].text.split()[:32], windows[0].text.split()[-32:])
        self.assertTrue(all(len(c.text.split()) <= 222 for c in windows))
        self.assertTrue(windows[-1].text.endswith("token599"))

    def test_section_boundary(self):
        text = "portfolio " * 170 + "\nKỹ năng\n" + "work " * 80
        windows = chunks(text, Tokenizer(), 224)
        self.assertNotIn("Kỹ năng", windows[0].text)
        self.assertIn("Kỹ năng", windows[1].text)

    def test_limits_retain_distant_sections(self):
        text = "Experience\n" + "x" * 22000 + "\nKỹ năng\nReact\nHọc vấn\n" + "y" * 22000 + "Đại học"
        sample = sample_sections(text, 20000)
        self.assertLessEqual(len(sample), 20000)
        for phrase in ["Experience", "React", "Đại học"]:
            self.assertIn(phrase, sample)

    def test_model_limit(self):
        tokenizer = Tokenizer()
        tokenizer.model_max_length = 80
        self.assertTrue(all(len(c.text.split()) <= 78 for c in chunks("a " * 150, tokenizer, 384)))
