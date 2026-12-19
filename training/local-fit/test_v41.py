"""Small stage-2 checks. No model artifact or CV dataset is needed."""

import unittest

import numpy as np
from evaluate_v41 import interpolation_probes, training_labels
from scipy import sparse
from threadpoolctl import threadpool_limits
from v41 import (
    BLOCKS,
    CONTEXT,
    GENERAL,
    LEVEL,
    RELEVANCE,
    SEEDS,
    class_weights,
    combine,
    cv_weights,
    fit_binary,
    folds,
    job_kernel,
    score,
    select_offsets,
)


class LocalTransferTests(unittest.TestCase):
    def test_training_labels_hide_validation_and_excluded_jobs(self):
        y = np.array([0, 2, 2, 1, 0])
        masked = training_labels(y, np.array([1, 3]))
        np.testing.assert_array_equal(masked, [-1, 2, -1, 1, -1])
        np.testing.assert_array_equal(y, [0, 2, 2, 1, 0])

    def test_probes_are_appended_without_modifying_benchmark_rows(self):
        docs = ["CV", "Developer " * 100, "Held " * 90]
        pairs = np.array([[0, 1], [0, 2]])
        texts, expanded = interpolation_probes(docs, pairs, np.array([0]))
        self.assertEqual(texts[:3], docs)
        self.assertEqual([len(t.split()) for t in texts[3:]], [12, 50])
        self.assertTrue(all(t.startswith("Developer") for t in texts[3:]))
        np.testing.assert_array_equal(expanded[:2], pairs)
        np.testing.assert_array_equal(expanded[2:], [[0, 3], [0, 4]])

    def test_only_learning_jobs_are_references(self):
        jobs = sparse.csr_matrix([[1.0, 0], [1.0, 0], [0, 1], [0.4, 0.3], [0, 0]])
        ids = np.array([10, 10, 22, 34, 50])
        anchors, strength = job_kernel(jobs, ids, np.array([0, 1]))
        self.assertEqual(anchors.shape, (1, 2))
        np.testing.assert_allclose(strength, [1, 1, 0, 0.36, 0])

    def test_probability_mass_and_interpolation(self):
        a = class_weights(np.array([0.0, 0.0]), np.log([3.0, 3.0]))
        b = class_weights(np.log([3.0, 3.0]), np.zeros(2))
        blended = combine(a, b, np.array([0.0, 1.0]))
        np.testing.assert_allclose(blended, [[0.5, 0.125, 0.375], [0.25, 0.375, 0.375]])
        np.testing.assert_array_equal(score(blended), [44, 56])

    def test_cv_frequency_reduces_each_rows_weight(self):
        weights = cv_weights([12, 42, 42, 42, 42])
        self.assertAlmostEqual(weights.mean(), 1.0)
        self.assertAlmostEqual(weights[0], 2 * weights[1])
        self.assertAlmostEqual(weights[1], weights[4])

    def test_held_labels_cannot_change_fit_and_a_is_excluded_from_level(self):
        x = np.array([1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0])
        y = np.array([0, 1, 2, 0, 2, 1, 1, 2])
        tr, te = np.arange(6), np.array([6, 7])
        ids = np.array([0, 1, 1, 2, 2, 2, 3, 4])

        def forecast(head):
            blocks = [x[:, None]] * len(BLOCKS)
            return fit_binary(blocks, head, y, ids, tr, te)[1]

        before = [forecast(head) for head in (RELEVANCE, LEVEL)]
        y[te] = 0
        for k, head in enumerate((RELEVANCE, LEVEL)):
            np.testing.assert_allclose(before[k], forecast(head))
        x[0] = 1e6
        np.testing.assert_allclose(before[1], forecast(LEVEL))

    def test_each_pair_predicted_once_without_crossing_groups(self):
        docs = [f"text {i}" for i in range(90)]
        pairs = np.array([(a, b) for a in range(45) for b in range(45, 90)])
        y = np.arange(len(pairs)) % 3
        for branch in (GENERAL, CONTEXT):
            for seed in SEEDS:
                seen = np.zeros(len(pairs))
                for tr, te in folds(docs, pairs, y, branch, seed):
                    seen[te] += 1
                    for col in range(2 if branch == GENERAL else 1):
                        self.assertFalse(
                            np.intersect1d(pairs[tr, col], pairs[te, col]).size
                        )
                np.testing.assert_array_equal(seen, np.ones(len(pairs)))

    def test_offsets_check_minority_recall_and_wrong_promotions(self):
        y = np.array([0] * 30 + [1, 2] * 5)
        raw = np.column_stack([np.where(y > 0, 3.0, -3.0), np.where(y == 2, 2.0, -2.0)])
        chosen = select_offsets(raw, y)
        self.assertTrue(chosen["limits_met"])
        self.assertEqual(chosen["metrics"]["accuracy"], 1.0)
        self.assertEqual(chosen["delta"], [0.0, 0.0])
        self.assertFalse(select_offsets(np.full_like(raw, -8.0), y)["limits_met"])
        self.assertFalse(select_offsets(np.full_like(raw, 8.0), y)["limits_met"])


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        unittest.main()
