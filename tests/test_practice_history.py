"""Tests for persisting practice interview and prep pack history."""
from datetime import datetime, timezone
import unittest
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app


class PracticeHistoryTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_create_and_list_practice_history(self):
        now = datetime.now(timezone.utc)
        mock_conn = AsyncMock()
        mock_conn.fetchrow = AsyncMock(
            return_value={
                "id": 7,
                "kind": "interview",
                "job_id": "gh:stripe:1",
                "title": "Software Engineering Intern",
                "company": "Stripe",
                "industry": "software",
                "score": 88,
                "summary": {"questions_answered": 3},
                "created_at": now,
            }
        )
        mock_conn.fetch = AsyncMock(
            return_value=[
                {
                    "id": 7,
                    "kind": "interview",
                    "job_id": "gh:stripe:1",
                    "title": "Software Engineering Intern",
                    "company": "Stripe",
                    "industry": "software",
                    "score": 88,
                    "summary": {"questions_answered": 3},
                    "created_at": now,
                }
            ]
        )

        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value={"id": 42, "username": "emma"})),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            post_res = self.client.post(
                "/api/account/practice-history",
                json={
                    "kind": "interview",
                    "job_id": "gh:stripe:1",
                    "title": "Software Engineering Intern",
                    "company": "Stripe",
                    "industry": "software",
                    "score": 88,
                    "summary": {"questions_answered": 3},
                },
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(post_res.status_code, 201)
            self.assertEqual(post_res.json()["score"], 88)

            list_res = self.client.get("/api/account/practice-history")
            self.assertEqual(list_res.status_code, 200)
            items = list_res.json()["items"]
            self.assertEqual(len(items), 1)
            self.assertEqual(items[0]["company"], "Stripe")

    def test_custom_prep_pack_endpoint(self):
        with patch("hives.careers.bee.enabled", return_value=False):
            res = self.client.post(
                "/api/bee/prep/custom",
                json={
                    "title": "Backend Intern",
                    "company": "Stripe",
                    "description": "Looking for Python, SQL, and Docker experience.",
                    "skills": ["Python", "SQL"],
                },
                headers={"origin": "http://testserver"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["company"], "Stripe")
        self.assertIn("ats_strategy", body)
        self.assertIn("outreach", body)
        self.assertIn("Python", body["matched_keywords"])
        self.assertTrue(len(body.get("resume_bullets", [])) >= 2)


if __name__ == "__main__":
    unittest.main()
