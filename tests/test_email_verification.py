"""Tests for account email verification, password reset, and weekly digest runner."""
import os
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient
from hives.careers.app import app
from scripts.send_weekly_digest import run_digest


class EmailVerificationAndResetTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_request_and_verify_email(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        mock_conn.fetchval = AsyncMock(return_value=1)
        mock_conn.fetchrow = AsyncMock(return_value={"user_id": 10, "email": "emma@usf.edu"})
        mock_tx = MagicMock()
        mock_tx.__aenter__ = AsyncMock(return_value=None)
        mock_tx.__aexit__ = AsyncMock(return_value=None)
        mock_conn.transaction = MagicMock(return_value=mock_tx)

        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.accounts.user", AsyncMock(return_value={"id": 10, "username": "emma"})),
            patch("hives.careers.subscriptions.send_html_email", AsyncMock(return_value=True)) as mock_send,
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            req_res = self.client.post(
                "/api/account/email/request-verification",
                json={"email": "Emma@USF.edu"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(req_res.status_code, 200)
            self.assertTrue(req_res.json()["sent"])
            self.assertEqual(req_res.json()["email"], "emma@usf.edu")
            mock_send.assert_called_once()

            ver_res = self.client.get("/api/account/email/verify?token=some-valid-token-value-123456")
            self.assertEqual(ver_res.status_code, 200)
            self.assertIn("Email verified", ver_res.text)

    def test_password_reset_flow_and_invalid_token(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        mock_conn.fetchval = AsyncMock(return_value=1)
        mock_conn.fetchrow = AsyncMock(side_effect=[{"id": 10, "email": "emma@usf.edu"}, {"user_id": 10}, None])
        mock_tx = MagicMock()
        mock_tx.__aenter__ = AsyncMock(return_value=None)
        mock_tx.__aexit__ = AsyncMock(return_value=None)
        mock_conn.transaction = MagicMock(return_value=mock_tx)

        with (
            patch("hives.careers.accounts.connection") as mock_ctx,
            patch("hives.careers.subscriptions.send_html_email", AsyncMock(return_value=True)),
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            req_res = self.client.post(
                "/api/account/password/request-reset",
                json={"email": "emma@usf.edu"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(req_res.status_code, 200)
            self.assertTrue(req_res.json()["sent"])

            conf_res = self.client.post(
                "/api/account/password/reset",
                json={"token": "valid-reset-token-123456", "new_password": "new-strong-password-123"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(conf_res.status_code, 200)
            self.assertTrue(conf_res.json()["ok"])

            bad_res = self.client.post(
                "/api/account/password/reset",
                json={"token": "expired-reset-token-123456", "new_password": "new-strong-password-123"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(bad_res.status_code, 400)

    def test_password_reset_rate_limited_after_five_attempts(self):
        mock_conn = AsyncMock()
        mock_conn.fetchval = AsyncMock(return_value=6)
        with patch("hives.careers.accounts.connection") as mock_ctx:
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res = self.client.post(
                "/api/account/password/request-reset",
                json={"email": "emma@usf.edu"},
                headers={"origin": "http://testserver"},
            )
            self.assertEqual(res.status_code, 429)

    async def test_digest_runner_unconfigured_and_configured(self):
        with patch.dict(os.environ, {"WORKBEE_SMTP_HOST": ""}, clear=False):
            res = await run_digest()
            self.assertFalse(res["configured"])

        mock_conn = AsyncMock()
        mock_conn.fetch = AsyncMock(return_value=[{"email": "a@u.edu"}])
        with (
            patch.dict(os.environ, {"WORKBEE_SMTP_HOST": "smtp.example.com"}, clear=False),
            patch("scripts.send_weekly_digest.connection") as mock_ctx,
            patch("scripts.send_weekly_digest.digest_preview", AsyncMock(return_value={"featured_drops": [{"title": "SWE"}]})),
            patch("scripts.send_weekly_digest._send_smtp_message") as mock_smtp,
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res = await run_digest()
            self.assertTrue(res["ok"])
            self.assertEqual(res["sent"], 1)
            mock_smtp.assert_called_once()


if __name__ == "__main__":
    unittest.main()
