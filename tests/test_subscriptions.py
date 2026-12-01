"""Tests for workBee email subscription and drop alert digest engine."""
from datetime import date, datetime, timedelta, timezone
import os
import unittest
from unittest.mock import patch, AsyncMock
from fastapi import HTTPException
from fastapi.testclient import TestClient
from hives.careers.app import app
from hives.careers.subscriptions import (
    subscribe,
    digest_preview,
    SubscribeRequest,
    unsubscribe_token,
    render_digest_email,
    collect_due_followups,
    render_followup_reminder_email,
)
from fastapi import HTTPException


class SubscriptionTests(unittest.IsolatedAsyncioTestCase):

    async def test_invalid_email_raises_422(self):
        req = SubscribeRequest(email="not-an-email")
        with self.assertRaises(HTTPException) as ctx:
            await subscribe(req)
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertIn("valid email", ctx.exception.detail)

    async def test_valid_email_subscribes_successfully(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        with patch("hives.careers.subscriptions.connection") as mock_ctx:
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None

            req = SubscribeRequest(email="Student@University.edu", target_term="summer-2027")
            res = await subscribe(req)
            self.assertTrue(res["ok"])
            self.assertEqual(res["email"], "student@university.edu")
            self.assertIn("Subscribed!", res["message"])
            mock_conn.execute.assert_called_once()
            args = mock_conn.execute.call_args[0]
            self.assertIn("INSERT INTO career_subscriptions", args[0])
            self.assertEqual(args[1], "student@university.edu")

    async def test_digest_preview_generates_featured_drops(self):
        now = datetime.now(timezone.utc)
        mock_jobs = [
            {
                "id": "gh:apple:123",
                "title": "Software Engineering Intern",
                "company": "Apple",
                "location": "Cupertino, CA",
                "open": True,
                "first_seen": (now - timedelta(days=2)).isoformat(),
                "apply_url": "https://jobs.apple.com/123",
                "workplace": "onsite",
            },
            {
                "id": "gh:google:456",
                "title": "Data Science Fellow",
                "company": "Google",
                "location": "New York, NY",
                "open": True,
                "first_seen": (now - timedelta(days=1)).isoformat(),
                "apply_url": "https://careers.google.com/456",
                "workplace": "hybrid",
            }
        ]
        with patch("hives.careers.catalog.cache", return_value=mock_jobs):
            digest = await digest_preview()
            self.assertTrue(digest["ok"])
            self.assertIn("workBee Weekly", digest["digest_title"])
            self.assertEqual(len(digest["featured_drops"]), 2)
            self.assertEqual(digest["featured_drops"][0]["company"], "Apple")
            self.assertTrue(digest["featured_drops"][0]["is_fresh"])

    def test_unsubscribe_endpoint_marks_subscriber_inactive(self):
        mock_conn = AsyncMock()
        mock_conn.execute = AsyncMock()
        token = unsubscribe_token("student@university.edu")
        client = TestClient(app)
        with patch("hives.careers.subscriptions.connection") as mock_ctx:
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res = client.get(f"/api/careers/subscribe/unsubscribe?email=student@university.edu&token={token}")
            self.assertEqual(res.status_code, 200)
            self.assertIn("You are unsubscribed", res.text)
            mock_conn.execute.assert_called_once()

    def test_unsubscribe_rejects_invalid_token(self):
        client = TestClient(app)
        res = client.get("/api/careers/subscribe/unsubscribe?email=student@university.edu&token=badtoken")
        self.assertEqual(res.status_code, 400)

    def test_render_digest_and_send_unconfigured(self):
        subject, text_body, html_body = render_digest_email(
            {
                "digest_title": "workBee Weekly Verified Drop Alert",
                "featured_drops": [
                    {"company": "Stripe", "title": "SWE Intern", "location": "SF", "apply_url": "https://stripe.com", "is_fresh": True}
                ],
            },
            "http://localhost:8001/api/careers/subscribe/unsubscribe?email=a@b.com&token=abc",
        )
        self.assertIn("Stripe", text_body)
        self.assertIn("Unsubscribe", html_body)
        self.assertIn("1 opportunities", subject)

        client = TestClient(app)
        with patch.dict(os.environ, {"WORKBEE_SMTP_HOST": ""}, clear=False):
            res = client.post("/api/careers/subscribe/send", headers={"origin": "http://testserver"})
            self.assertEqual(res.status_code, 200)
            self.assertFalse(res.json()["configured"])

    def test_send_weekly_digest_dispatches_to_active_subscribers(self):
        mock_conn = AsyncMock()
        mock_conn.fetch = AsyncMock(return_value=[{"email": "a@u.edu"}, {"email": "b@u.edu"}])
        client = TestClient(app)
        with (
            patch.dict(os.environ, {"WORKBEE_SMTP_HOST": "smtp.example.com", "WORKBEE_SMTP_PORT": "587"}, clear=False),
            patch("hives.careers.subscriptions.connection") as mock_ctx,
            patch("hives.careers.catalog.cache", return_value=[{"id": "1", "title": "SWE", "company": "Acme", "open": True}]),
            patch("hives.careers.subscriptions._send_smtp_message") as mock_send,
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res = client.post("/api/careers/subscribe/send", headers={"origin": "http://testserver"})
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["sent"], 2)
            self.assertEqual(mock_send.call_count, 2)

    def test_collect_due_followups_and_send_reminders(self):
        today = datetime.now(timezone.utc).date()
        due_day = (today + timedelta(days=2)).isoformat()
        far_day = (today + timedelta(days=10)).isoformat()
        rows = [
            {
                "email": "emma@usf.edu",
                "applications": {"custom:1": "applied", "custom:2": "rejected", "custom:3": "saved"},
                "application_details": {
                    "custom:1": {"follow_up": due_day, "next_action": "Email recruiter", "custom_job": {"company": "Stripe", "title": "SWE Intern"}},
                    "custom:2": {"follow_up": due_day, "next_action": "Skip rejected"},
                    "custom:3": {"follow_up": far_day, "next_action": "Too far"},
                },
            }
        ]
        due = collect_due_followups(rows, today=today, window_days=3)
        self.assertEqual(len(due), 1)
        self.assertEqual(len(due[0]["items"]), 1)
        self.assertEqual(due[0]["items"][0]["company"], "Stripe")

        subj, text_body, html_body = render_followup_reminder_email(due[0]["items"])
        self.assertIn("1 upcoming follow-up", subj)
        self.assertIn("Email recruiter", text_body)
        self.assertIn("Stripe", html_body)

        mock_conn = AsyncMock()
        mock_conn.fetch = AsyncMock(return_value=rows)
        client = TestClient(app)
        with (
            patch.dict(os.environ, {"WORKBEE_SMTP_HOST": "smtp.example.com"}, clear=False),
            patch("hives.careers.subscriptions.connection") as mock_ctx,
            patch("hives.careers.subscriptions.send_html_email", AsyncMock(return_value=True)) as mock_send,
        ):
            mock_ctx.return_value.__aenter__.return_value = mock_conn
            mock_ctx.return_value.__aexit__.return_value = None
            res = client.post("/api/careers/reminders/send", headers={"origin": "http://testserver"})
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["sent"], 1)
            mock_send.assert_called_once()


if __name__ == "__main__":
    unittest.main()
