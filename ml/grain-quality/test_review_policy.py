import unittest

from review_policy import MODEL_VERSION, needs_manual_review


class ReviewPolicyTests(unittest.TestCase):
    def test_band_is_inclusive_and_only_applies_to_the_evaluated_model(self):
        for score in (0.275, 0.5, 0.725):
            self.assertTrue(needs_manual_review(MODEL_VERSION, score))
        for score in (0.274, 0.726):
            self.assertFalse(needs_manual_review(MODEL_VERSION, score))
        self.assertFalse(needs_manual_review("new-model", 0.5))
