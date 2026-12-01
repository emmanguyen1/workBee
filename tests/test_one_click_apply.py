"""Tests for saved apply materials, 1-click auto-apply, and practice history deletion."""
import unittest
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app


class OneClickApplyTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_save_and_get_apply_materials(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        mock_conn.fetchrow = AsyncMock(
            return_value={
                "apply_materials": {
                    "applicant_name": "Emma Nguyen",
                    "applicant_email": "emma@usf.edu",
                    "phone": "555-0100",
                    "work_authorization": "US Citizen",
                    "portfolio_url": "https://github.com/emmanguyen1",
                    "default_note": "Excited to contribute!",
                },
                "identity": {},
                "email": "emma@usf.edu",
            }
        )
        account = {"id": 1, "username": "emma", "identity": {}}
        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            put_res = self.client.put(
                "/api/account/apply-materials",
                json={
                    "applicant_name": "Emma Nguyen",
                    "applicant_email": "emma@usf.edu",
                    "phone": "555-0100",
                    "work_authorization": "US Citizen",
                },
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(put_res.status_code, 200)
            self.assertTrue(put_res.json()["ok"])

            get_res = self.client.get("/api/account/apply-materials")
            self.assertEqual(get_res.status_code, 200)
            self.assertEqual(get_res.json()["applicant_name"], "Emma Nguyen")

    def test_one_click_apply_succeeds_and_requires_materials(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        mock_conn.fetchrow = AsyncMock(
            return_value={
                "apply_materials": {"applicant_name": "Emma Nguyen", "applicant_email": "emma@usf.edu"},
                "identity": {},
                "profile": {"skills": [{"skill": "Python"}, {"skill": "SQL"}]},
                "email": "emma@usf.edu",
            }
        )
        account = {"id": 1, "username": "emma", "identity": {}, "profile": {}}
        job = {"id": "gh:stripe:1", "title": "SWE Intern", "company": "Stripe", "apply_url": "https://stripe.com/jobs/1"}

        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
            patch("hives.careers.store.get_job", AsyncMock(return_value=job)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            res = self.client.post(
                "/api/careers/apply/one-click",
                json={"job_id": "gh:stripe:1"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["status"], "applied")
            self.assertEqual(body["packet"]["skills_attached"], ["Python", "SQL"])

        # Missing materials -> 422
        mock_conn.fetchrow = AsyncMock(return_value={"apply_materials": {}, "identity": {}, "profile": {}, "email": None})
        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res_missing = self.client.post(
                "/api/careers/apply/one-click",
                json={"job_id": "gh:stripe:1"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(res_missing.status_code, 422)

    def test_delete_practice_history(self):
        mock_conn = AsyncMock()
        mock_conn.fetchval = AsyncMock(side_effect=[7, None])
        account = {"id": 1, "username": "emma"}
        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value=account)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            ok_res = self.client.delete("/api/account/practice-history/7", headers={"origin": "http://testserver"})
            self.assertEqual(ok_res.status_code, 200)
            self.assertEqual(ok_res.json()["id"], 7)

            miss_res = self.client.delete("/api/account/practice-history/999", headers={"origin": "http://testserver"})
            self.assertEqual(miss_res.status_code, 404)


if __name__ == "__main__":
    unittest.main()
