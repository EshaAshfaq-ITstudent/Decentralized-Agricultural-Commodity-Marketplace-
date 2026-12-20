import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor

from api import Model, create_app
from features import FEATURES, to_matrix
from forest_json import Forest, export_forest
from simulate import simulate, write_csv
from train import MODEL_VERSION, chronological_split, load_rows, train

SAMPLE = {"distance_km": 420, "weight_t": 22, "dispatch_hour": 22, "day_of_week": 5, "month": 8,
          "carrier_delay_rate": 0.4, "carrier_trips": 60, "road_quality": 2, "weather_severity": 2}


class DeliveryDelayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.root = Path(cls.folder.name)
        cls.data = cls.root / "shipments.csv"
        write_csv(cls.data, simulate(1500, 7))
        cls.result = train(cls.data, cls.root / "out", 1)
        cls.model_path = cls.root / "out" / "delivery-model.json"

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def test_simulation_is_reproducible(self):
        self.assertEqual(simulate(50, 3), simulate(50, 3))
        self.assertNotEqual(simulate(50, 3), simulate(50, 4))

    def test_split_is_chronological_and_never_leaks_future_rows(self):
        train_rows, valid_rows, test_rows = chronological_split(load_rows(self.data))
        self.assertLessEqual(train_rows[-1]["dispatched_at"], valid_rows[0]["dispatched_at"])
        self.assertLessEqual(valid_rows[-1]["dispatched_at"], test_rows[0]["dispatched_at"])
        self.assertEqual(len(train_rows) + len(valid_rows) + len(test_rows), 1500)

    def test_model_beats_both_baselines_on_held_out_data(self):
        c, r = self.result["classification_test"], self.result["regression_test"]
        self.assertGreater(c["random_forest"]["f1"], c["majority_class"]["f1"])
        self.assertGreater(c["random_forest"]["f1"], c["poor_road_or_severe_weather_rule"]["f1"])
        self.assertLess(r["random_forest_mae"], r["naive_planned_hours_mae"])
        self.assertIn("SIMULATED", self.result["data"])

    def test_json_forest_matches_scikit_learn(self):
        rows = load_rows(self.data)[:300]
        x, y = to_matrix(rows), np.asarray([int(r["delayed"]) for r in rows])
        hours = np.asarray([float(r["actual_hours"]) for r in rows])
        clf = RandomForestClassifier(n_estimators=8, max_depth=5, random_state=0).fit(x, y)
        reg = RandomForestRegressor(n_estimators=8, max_depth=5, random_state=0).fit(x, hours)
        fc, fr = Forest(export_forest(clf)), Forest(export_forest(reg))
        for row in x[:25]:
            self.assertAlmostEqual(fc.probability(row), clf.predict_proba(row[None])[0, 1], places=6)
            self.assertAlmostEqual(fr.regress(row)[0], reg.predict(row[None])[0], places=6)

    def test_api_returns_versioned_timestamped_prediction(self):
        with TestClient(create_app(self.model_path)) as client:
            self.assertEqual(client.get("/health").json()["model_version"], MODEL_VERSION)
            body = client.post("/predict/delivery", json=SAMPLE).json()
            self.assertEqual(body["model_version"], MODEL_VERSION)
            self.assertTrue(body["advisory"])
            self.assertIn(body["risk_level"], {"low", "medium", "high"})
            self.assertLessEqual(body["estimated_hours_p10"], body["estimated_hours_p90"])
            self.assertTrue(0 <= body["delay_probability"] <= 1)
            self.assertIn("timestamp", body)
            calm = dict(SAMPLE, road_quality=0, weather_severity=0, dispatch_hour=11, carrier_delay_rate=0.05, distance_km=60)
            self.assertLess(client.post("/predict/delivery", json=calm).json()["delay_probability"], body["delay_probability"])

    def test_api_rejects_out_of_range_and_missing_inputs(self):
        with TestClient(create_app(self.model_path)) as client:
            for bad in (dict(SAMPLE, distance_km=-5), dict(SAMPLE, road_quality=3), dict(SAMPLE, dispatch_hour=24),
                        {k: v for k, v in SAMPLE.items() if k != "weight_t"}):
                self.assertEqual(client.post("/predict/delivery", json=bad).status_code, 422)

    def test_missing_or_corrupt_model_reports_unavailable_not_a_guess(self):
        corrupt = self.root / "corrupt.json"
        corrupt.write_text("{not json", encoding="utf-8")
        wrong = self.root / "wrong.json"
        wrong.write_text(json.dumps({"features": ["x"], "model_version": "v", "decision_threshold": .5}), encoding="utf-8")
        for path in (self.root / "missing.json", corrupt, wrong):
            with TestClient(create_app(path)) as client:
                self.assertEqual(client.get("/health").status_code, 503)
                answer = client.post("/predict/delivery", json=SAMPLE)
                self.assertEqual(answer.status_code, 503)
                self.assertEqual(answer.json()["detail"]["status"], "unavailable")

    def test_artifact_contains_no_pickle_only_json(self):
        artifact = json.loads(self.model_path.read_text(encoding="utf-8"))
        self.assertEqual(artifact["features"], FEATURES)
        Model(artifact)


if __name__ == "__main__":
    unittest.main()
