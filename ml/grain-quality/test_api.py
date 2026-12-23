import unittest
from unittest.mock import patch
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from api import MAX_BYTES, create_app


class QualityApiTests(unittest.TestCase):
    def setUp(self):
        self.folder = self.enterContext(TemporaryDirectory())
        path = Path(self.folder) / "model.npz"
        np.savez(path, weights=np.zeros(1728), bias=2,
                 version="fixture-v1", preprocessing="rgb-pad24-v1")
        self.path = path
        self.client = self.enterContext(TestClient(create_app(path)))

    def upload(self, content):
        return self.client.post("/predict", files={"image": ("test.png", content, "image/png")})

    def test_ready_and_advisory_prediction(self):
        self.assertEqual(self.client.get("/health").json()["model_version"], "fixture-v1")
        image = BytesIO()
        Image.new("RGB", (24, 20)).save(image, "PNG")
        prediction = self.upload(image.getvalue())
        self.assertEqual(prediction.status_code, 200)
        self.assertEqual(prediction.json()["label"], "damage")
        self.assertGreater(prediction.json()["confidence"], 0.8)
        self.assertTrue(prediction.json()["advisory"])
        self.assertEqual(self.client.get("/docs").status_code, 200)

    def test_rejects_invalid_and_oversized_uploads(self):
        self.assertEqual(self.upload(b"not an image").status_code, 415)
        self.assertEqual(self.upload(b"x" * (MAX_BYTES + 1)).status_code, 413)

    def test_total_multipart_size_is_bounded(self):
        result = self.client.post("/predict", files={
            "image": ("test.png", b"x", "image/png"),
            "extra": ("unrelated.bin", b"x" * (MAX_BYTES + 128 * 1024)),
        })
        self.assertEqual(result.status_code, 413)
        self.assertIn("multipart size", result.json()["detail"])

    def test_comparison_is_optional_and_experimental_always_requires_review(self):
        image = BytesIO()
        Image.new("RGB", (24, 20)).save(image, "PNG")
        files = {"image": ("test.png", image.getvalue(), "image/png")}
        self.assertEqual(self.client.post("/predict?compare=true", files=files).status_code, 503)
        with patch("api.ExperimentalCnn") as load_cnn:
            load_cnn.return_value.version = "fixture-cnn"
            load_cnn.return_value.damage_score.return_value = .93
            with TestClient(create_app(self.path, "optional.pt")) as client:
                default = client.post("/predict", files=files).json()
                compared = client.post("/predict?compare=true", files=files).json()
                self.assertNotIn("comparison", default)
                experimental = compared.pop("comparison")
                self.assertEqual(default, compared)
                self.assertTrue(experimental["experimental"])
                self.assertTrue(experimental["review_required"])
                self.assertEqual(experimental["model_version"], "fixture-cnn")
                load_cnn.return_value.damage_score.assert_called_once()

    def test_missing_model_is_unavailable(self):
        with TestClient(create_app(Path(self.folder) / "missing.npz")) as client:
            self.assertEqual(client.get("/health").status_code, 503)
            self.assertEqual(client.post("/predict", files={"image": ("a.png", b"x")}).status_code, 503)


if __name__ == "__main__":
    unittest.main()
