"""Tests for Workday feed adapter and source-health reporting."""
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app
from hives.careers.feeds import fetch_board, normalize, parse_workday_board
from hives.careers.store import source_health


class WorkdayAndHealthTests(unittest.IsolatedAsyncioTestCase):
    def test_parse_workday_board_validation(self):
        self.assertEqual(parse_workday_board("harvard:wd1:HarvardCareers"), ("harvard", "wd1", "HarvardCareers"))
        with self.assertRaises(ValueError):
            parse_workday_board("invalid-format")
        with self.assertRaises(ValueError):
            parse_workday_board("harvard:badcluster:HarvardCareers")

    def test_normalize_workday_posting(self):
        emp = {"name": "Harvard University", "source": "workday", "board": "harvard:wd1:HarvardCareers"}
        raw = {
            "title": "Research Assistant",
            "externalPath": "/job/Cambridge-MA/Research-Assistant_R123",
            "locationsText": "Cambridge, MA",
            "postedOn": "Posted Today",
            "bulletFields": ["R123", "Full time"],
            "reqId": "R123",
        }
        job = normalize(emp, raw)
        self.assertEqual(job["id"], "workday:harvard:wd1:HarvardCareers:R123")
        self.assertEqual(job["company"], "Harvard University")
        self.assertEqual(
            job["apply_url"],
            "https://harvard.wd1.myworkdayjobs.com/en-US/HarvardCareers/job/Cambridge-MA/Research-Assistant_R123",
        )
        self.assertEqual(job["location"], "Cambridge, MA")

    async def test_fetch_board_workday_paginates(self):
        emp = {"name": "Mayo Clinic", "source": "workday", "board": "mayoclinic:wd5:MayoClinicCareers"}
        mock_resp = MagicMock()
        mock_resp.raise_for_status = MagicMock()
        mock_resp.json.return_value = {
            "total": 1,
            "jobPostings": [
                {
                    "title": "Clinical Data Intern",
                    "externalPath": "/job/Rochester-MN/Intern_1",
                    "locationsText": "Rochester, MN",
                    "reqId": "REQ1",
                }
            ],
        }
        mock_client = AsyncMock()
        mock_client.post = AsyncMock(return_value=mock_resp)
        jobs = await fetch_board(mock_client, emp)
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["title"], "Clinical Data Intern")

    async def test_source_health_classification_and_endpoint(self):
        now = datetime.now(timezone.utc)
        configured = [
            {"name": "Stripe", "source": "greenhouse", "board": "stripe"},
            {"name": "Mayo Clinic", "source": "workday", "board": "mayoclinic:wd5:MayoClinicCareers"},
            {"name": "OldCo", "source": "lever", "board": "oldco"},
            {"name": "NewCo", "source": "ashby", "board": "newco"},
        ]
        mock_conn = AsyncMock()
        mock_conn.fetch = AsyncMock(
            return_value=[
                {
                    "key": "greenhouse:stripe",
                    "company": "Stripe",
                    "checked_at": now - timedelta(minutes=10),
                    "attempted_at": now - timedelta(minutes=10),
                    "error": None,
                    "open_count": 12,
                },
                {
                    "key": "workday:mayoclinic:wd5:MayoClinicCareers",
                    "company": "Mayo Clinic",
                    "checked_at": now - timedelta(days=2),
                    "attempted_at": now - timedelta(minutes=5),
                    "error": "HTTP 503",
                    "open_count": 3,
                },
                {
                    "key": "lever:oldco",
                    "company": "OldCo",
                    "checked_at": now - timedelta(days=3),
                    "attempted_at": now - timedelta(days=3),
                    "error": None,
                    "open_count": 1,
                },
            ]
        )
        mock_conn.close = AsyncMock()

        with patch("hives.careers.store.db.connect", AsyncMock(return_value=mock_conn)):
            report = await source_health(configured)
            self.assertEqual(report["summary"]["healthy"], 1)
            self.assertEqual(report["summary"]["failing"], 1)
            self.assertEqual(report["summary"]["stale"], 1)
            self.assertEqual(report["summary"]["uninitialized"], 1)

        client = TestClient(app)
        with patch("hives.careers.store.source_health", AsyncMock(return_value=report)):
            res = client.get("/api/careers/sources/health")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["total"], 4)


if __name__ == "__main__":
    unittest.main()
