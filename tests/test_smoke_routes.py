"""Smoke tests verifying all workBee pages, health, and cron refresh auth."""
import os
import unittest
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app


class RouteSmokeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health_and_html_pages_return_200(self):
        health = self.client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()["app"], "workBee")

        for path in ("/", "/account", "/practice", "/sandbox", "/prep", "/behavioral"):
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200, f"Expected 200 for {path}")
            self.assertIn("text/html", res.headers.get("content-type", ""))

        for asset in (
            "/careers/assets/app.mjs",
            "/careers/assets/logic.mjs",
            "/careers/assets/auth.mjs",
            "/careers/assets/bee.mjs",
            "/careers/assets/styles.css",
            "/careers/assets/workbee-logo.png",
        ):
            res = self.client.get(asset)
            self.assertEqual(res.status_code, 200, f"Expected 200 for {asset}")

        self.assertEqual(self.client.get("/api/bee/status").status_code, 200)
        self.assertEqual(self.client.get("/api/careers/programs").status_code, 200)

    def test_cron_refresh_auth_and_batch_dispatch(self):
        with patch.dict(os.environ, {"WORKBEE_DIGEST_SECRET": "topsecret"}, clear=False):
            bad = self.client.post("/api/careers/refresh/cron", headers={"x-workbee-cron-secret": "wrong"})
            self.assertEqual(bad.status_code, 403)

            mock_conn = AsyncMock()
            mock_conn.execute = AsyncMock()
            mock_conn.close = AsyncMock()
            with (
                patch("hives.careers.refresh.db.connect", AsyncMock(return_value=mock_conn)),
                patch("hives.careers.refresh.initialize", AsyncMock()),
                patch("hives.careers.refresh.run_serverless_batch", AsyncMock()),
            ):
                ok = self.client.post("/api/careers/refresh/cron", headers={"x-workbee-cron-secret": "topsecret"})
                self.assertEqual(ok.status_code, 200)
                self.assertTrue(ok.json()["ok"])


if __name__ == "__main__":
    unittest.main()
