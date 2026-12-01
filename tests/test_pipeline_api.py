"""Tests for application pipeline delete, bulk update, and summary endpoints."""
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app


class PipelineApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_delete_and_bulk_update_applications(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        mock_tx = MagicMock()
        mock_tx.__aenter__ = AsyncMock(return_value=None)
        mock_tx.__aexit__ = AsyncMock(return_value=None)
        mock_conn.transaction = MagicMock(return_value=mock_tx)

        account = {
            "id": 1,
            "username": "emma",
            "applications": {"gh:stripe:1": "saved", "gh:figma:2": "preparing"},
            "application_details": {"gh:stripe:1": {"notes": "hi"}},
        }
        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            del_res = self.client.delete(
                "/api/account/applications/gh:stripe:1",
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(del_res.status_code, 200)
            self.assertTrue(del_res.json()["ok"])

            bulk_res = self.client.patch(
                "/api/account/applications/bulk",
                json={"job_ids": ["gh:stripe:1", "gh:figma:2"], "status": "applied"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(bulk_res.status_code, 200)
            self.assertEqual(bulk_res.json()["updated"], 2)
            self.assertEqual(bulk_res.json()["status"], "applied")

    def test_pipeline_summary_metrics(self):
        due = (datetime.now(timezone.utc).date() + timedelta(days=1)).isoformat()
        account = {
            "id": 1,
            "username": "emma",
            "applications": {
                "j1": "applied",
                "j2": "interview",
                "j3": "offer",
                "j4": "rejected",
                "j5": "saved",
            },
            "application_details": {
                "j1": {"follow_up": due},
                "j4": {"follow_up": due},
            },
        }
        mock_conn = AsyncMock()
        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            res = self.client.get("/api/account/pipeline/summary")
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(body["total"], 5)
            self.assertEqual(body["total_active"], 4)
            self.assertEqual(body["response_rate_pct"], 75)
            self.assertEqual(body["interview_rate_pct"], 50)
            self.assertEqual(body["due_followups"], 1)


if __name__ == "__main__":
    unittest.main()
