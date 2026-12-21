import unittest
from fastapi.testclient import TestClient
import api

NORMAL = dict(order_value_eth=1.0, price_vs_reserve_pct=10, party_cancel_rate=0.05, party_orders_7d=2, hours_create_to_fund=15)
SUSPICIOUS = dict(order_value_eth=40, price_vs_reserve_pct=300, party_cancel_rate=0.8, party_orders_7d=25, hours_create_to_fund=0.05)


class RiskApiTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(api.app)

    def test_suspicious_scores_higher_and_explains_why(self):
        a = self.client.post("/predict/risk", json=NORMAL).json()
        b = self.client.post("/predict/risk", json=SUSPICIOUS).json()
        self.assertEqual((a["status"], b["status"]), ("ok", "ok"))
        self.assertGreater(b["risk_score"], a["risk_score"])
        self.assertTrue(b["flagged"] and not a["flagged"])
        self.assertTrue(b["reason_indicators"])
        self.assertTrue(a["model_version"] and a["timestamp"])

    def test_invalid_input_is_rejected(self):
        self.assertEqual(self.client.post("/predict/risk", json={**NORMAL, "party_cancel_rate": 2}).status_code, 422)

    def test_unavailable_model_is_reported_not_crashed(self):
        saved, api._bundle = api._bundle, None
        try:
            r = self.client.post("/predict/risk", json=NORMAL).json()
            self.assertEqual((r["status"], r["risk_score"]), ("unavailable", None))
            self.assertEqual(self.client.get("/health").json()["status"], "unavailable")
        finally:
            api._bundle = saved


if __name__ == "__main__":
    unittest.main()
