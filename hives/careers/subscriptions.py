"""Subscription and drop alert digest engine for workBee."""
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
import hashlib
import hmac
import html
import json
import os
import re
import smtplib
from typing import Optional
from urllib.parse import urlencode
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from core import db

router = APIRouter()

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")


def _signing_secret() -> bytes:
    secret = (
        os.getenv("WORKBEE_SUBSCRIPTION_SECRET")
        or os.getenv("CAREERS_SESSION_SECRET")
        or os.getenv("SESSION_SECRET")
        or "workbee-dev-subscription-secret"
    )
    return secret.encode("utf-8")


def unsubscribe_token(email: str) -> str:
    normalized = email.strip().lower().encode("utf-8")
    return hmac.new(_signing_secret(), normalized, hashlib.sha256).hexdigest()[:32]


def verify_unsubscribe_token(email: str, token: str) -> bool:
    expected = unsubscribe_token(email)
    return hmac.compare_digest(expected, (token or "").strip())


def build_unsubscribe_url(email: str, base_url: str | None = None) -> str:
    root = (base_url or os.getenv("WORKBEE_PUBLIC_URL") or "http://localhost:8001").rstrip("/")
    qs = urlencode({"email": email.strip().lower(), "token": unsubscribe_token(email)})
    return f"{root}/api/careers/subscribe/unsubscribe?{qs}"


async def initialize(conn) -> None:
    await conn.execute("""
        CREATE TABLE IF NOT EXISTS career_subscriptions (
            email TEXT PRIMARY KEY,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
            active BOOLEAN NOT NULL DEFAULT true
        );
        CREATE INDEX IF NOT EXISTS career_subscriptions_active_idx ON career_subscriptions(active, created_at DESC);
    """)


@asynccontextmanager
async def connection():
    conn = None
    try:
        conn = await db.connect()
        await initialize(conn)
        yield conn
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, "Subscription storage is temporarily unavailable.") from exc
    finally:
        if conn:
            await conn.close()


class SubscribeRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    target_term: Optional[str] = Field(default="summer-2027", max_length=50)
    preferences: Optional[dict] = Field(default_factory=dict)


@router.post("/api/careers/subscribe")
async def subscribe(req: SubscribeRequest):
    email = req.email.strip().lower()
    if not EMAIL_REGEX.match(email):
        raise HTTPException(422, "Please enter a valid email address.")

    async with connection() as conn:
        prefs = req.preferences or {}
        if req.target_term:
            prefs["target_term"] = req.target_term

        await conn.execute("""
            INSERT INTO career_subscriptions (email, preferences, active, updated_at)
            VALUES ($1, $2::jsonb, true, now())
            ON CONFLICT (email) DO UPDATE SET
                active = true,
                preferences = EXCLUDED.preferences,
                updated_at = now()
        """, email, json.dumps(prefs))

    return {
        "ok": True,
        "email": email,
        "message": "Subscribed! You will receive weekly verified drop alerts for newly posted opportunities.",
        "unsubscribe_url": build_unsubscribe_url(email),
    }


@router.get("/api/careers/subscribe/unsubscribe", response_class=HTMLResponse)
async def unsubscribe(email: str = Query(...), token: str = Query(...)):
    normalized = email.strip().lower()
    if not EMAIL_REGEX.match(normalized) or not verify_unsubscribe_token(normalized, token):
        raise HTTPException(400, "Invalid or expired unsubscribe link.")

    async with connection() as conn:
        await conn.execute(
            "UPDATE career_subscriptions SET active = false, updated_at = now() WHERE email = $1",
            normalized,
        )

    safe_email = html.escape(normalized)
    return HTMLResponse(
        f"<!doctype html><html><head><meta charset='utf-8'><title>Unsubscribed - workBee</title></head>"
        f"<body style='font-family:system-ui,sans-serif;max-width:520px;margin:4rem auto;padding:1.5rem;'>"
        f"<h1>You are unsubscribed</h1>"
        f"<p><strong>{safe_email}</strong> will no longer receive workBee weekly drop alerts.</p>"
        f"<p><a href='/'>Return to workBee</a></p></body></html>"
    )


@router.get("/api/careers/subscribe/preview")
async def digest_preview():
    """Generates the weekly drop alert digest showcasing new verified opportunities."""
    from hives.careers.catalog import cache as catalog_cache
    now = datetime.now(timezone.utc)
    jobs = catalog_cache() or []

    verified_drops = []
    for job in jobs[:150]:
        if not job.get("open", True):
            continue
        is_fresh = False
        first_seen = job.get("first_seen")
        if first_seen:
            try:
                fs_dt = datetime.fromisoformat(str(first_seen).replace("Z", "+00:00"))
                if (now - fs_dt).days <= 14:
                    is_fresh = True
            except Exception:
                pass
        verified_drops.append({
            "id": job.get("id"),
            "title": job.get("title"),
            "company": job.get("company"),
            "location": job.get("location"),
            "term": "Summer 2027",
            "apply_url": job.get("apply_url") or job.get("url"),
            "is_fresh": is_fresh,
            "workplace": job.get("workplace", "hybrid"),
        })
        if len(verified_drops) >= 10:
            break

    return {
        "ok": True,
        "generated_at": now.isoformat(),
        "digest_title": "workBee Weekly Verified Drop Alert",
        "total_active_drops": len(verified_drops),
        "featured_drops": verified_drops
    }


def render_digest_email(digest: dict, unsub_url: str) -> tuple[str, str, str]:
    drops = digest.get("featured_drops") or []
    subject = f"{digest.get('digest_title', 'workBee Weekly Drop Alert')} ({len(drops)} opportunities)"

    text_lines = [subject, "=" * len(subject), ""]
    html_items = []
    for d in drops:
        title = str(d.get("title") or "Opportunity")
        company = str(d.get("company") or "Employer")
        location = str(d.get("location") or "Unspecified")
        url = str(d.get("apply_url") or "")
        badge = " [NEW]" if d.get("is_fresh") else ""
        text_lines.append(f"- {company}: {title} ({location}){badge}")
        if url:
            text_lines.append(f"  Apply: {url}")
        link_html = (
            f"<a href='{html.escape(url, quote=True)}' style='color:#92400E;font-weight:600;'>Apply</a>"
            if url else ""
        )
        html_items.append(
            f"<li style='margin-bottom:12px;'>"
            f"<strong>{html.escape(company)}</strong> &mdash; {html.escape(title)} "
            f"<span style='color:#64748B;'>({html.escape(location)})</span> {link_html}"
            f"</li>"
        )

    text_lines.extend(["", f"Unsubscribe: {unsub_url}"])
    html_body = (
        f"<div style='font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;color:#0F172A;'>"
        f"<h2 style='margin-bottom:8px;'>{html.escape(digest.get('digest_title', 'workBee Weekly Drop Alert'))}</h2>"
        f"<p style='color:#475569;'>Freshly verified opportunities from workBee:</p>"
        f"<ul style='padding-left:20px;'>{''.join(html_items)}</ul>"
        f"<hr style='border:none;border-top:1px solid #E2E8F0;margin:24px 0;'>"
        f"<p style='font-size:12px;color:#64748B;'>"
        f"You received this because you subscribed to workBee drop alerts. "
        f"<a href='{html.escape(unsub_url, quote=True)}'>Unsubscribe</a>"
        f"</p></div>"
    )
    return subject, "\n".join(text_lines), html_body


def _smtp_config() -> dict | None:
    host = (os.getenv("WORKBEE_SMTP_HOST") or "").strip()
    if not host:
        return None
    port = int(os.getenv("WORKBEE_SMTP_PORT") or "587")
    user = (os.getenv("WORKBEE_SMTP_USER") or "").strip()
    password = (os.getenv("WORKBEE_SMTP_PASS") or "").strip()
    sender = (os.getenv("WORKBEE_SMTP_FROM") or user or "alerts@workbee.local").strip()
    use_ssl = (os.getenv("WORKBEE_SMTP_SSL") or "").strip().lower() in {"1", "true", "yes"}
    return {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "sender": sender,
        "use_ssl": use_ssl,
    }


def _send_smtp_message(cfg: dict, to_email: str, subject: str, text_body: str, html_body: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = cfg["sender"]
    msg["To"] = to_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    if cfg["use_ssl"]:
        with smtplib.SMTP_SSL(cfg["host"], cfg["port"], timeout=15) as server:
            if cfg["user"] and cfg["password"]:
                server.login(cfg["user"], cfg["password"])
            server.send_message(msg)
    else:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=15) as server:
            server.ehlo()
            if server.has_extn("starttls"):
                server.starttls()
                server.ehlo()
            if cfg["user"] and cfg["password"]:
                server.login(cfg["user"], cfg["password"])
            server.send_message(msg)


async def send_html_email(to_email: str, subject: str, text_body: str, html_body: str) -> bool:
    """Shared async email helper; returns False when SMTP is not configured."""
    cfg = _smtp_config()
    if not cfg:
        return False
    await run_in_threadpool(_send_smtp_message, cfg, to_email, subject, text_body, html_body)
    return True


@router.post("/api/careers/subscribe/send")
async def send_weekly_digest(request: Request):
    """Send the weekly drop alert digest to active subscribers via SMTP."""
    cron_secret = (os.getenv("WORKBEE_DIGEST_SECRET") or "").strip()
    provided = (request.headers.get("x-workbee-cron-secret") or "").strip()
    if cron_secret:
        if not hmac.compare_digest(cron_secret, provided):
            raise HTTPException(403, "Invalid digest trigger secret.")
    else:
        from hives.careers.accounts import same_origin
        same_origin(request)

    cfg = _smtp_config()
    if not cfg:
        return {
            "ok": False,
            "configured": False,
            "sent": 0,
            "failed": 0,
            "reason": "SMTP is not configured (set WORKBEE_SMTP_HOST).",
        }

    digest = await digest_preview()
    if not digest.get("featured_drops"):
        return {"ok": True, "configured": True, "sent": 0, "failed": 0, "reason": "No open drops to send."}

    async with connection() as conn:
        rows = await conn.fetch("SELECT email, preferences FROM career_subscriptions WHERE active = true")

    from hives.careers.catalog import cache as catalog_cache
    all_jobs = [j for j in (catalog_cache() or []) if j.get("open", True)]

    sent = 0
    failed = 0
    for row in rows:
        email = row["email"]
        prefs = row["preferences"] if "preferences" in row else {}
        if isinstance(prefs, str):
            try:
                prefs = json.loads(prefs)
            except Exception:
                prefs = {}
        custom_digest = digest
        if isinstance(prefs, dict) and (prefs.get("career_fields") or prefs.get("workplaces")):
            fields = set(prefs.get("career_fields") or [])
            wps = set(prefs.get("workplaces") or [])
            matched = [
                {
                    "id": j.get("id"),
                    "title": j.get("title"),
                    "company": j.get("company"),
                    "location": j.get("location"),
                    "term": prefs.get("target_term") or "Summer 2027",
                    "apply_url": j.get("apply_url") or j.get("url"),
                    "is_fresh": True,
                    "workplace": j.get("workplace", "hybrid"),
                }
                for j in all_jobs[:200]
                if (not fields or j.get("career_field") in fields) and (not wps or j.get("workplace") in wps)
            ][:10]
            if matched:
                custom_digest = {**digest, "featured_drops": matched, "total_active_drops": len(matched)}
        unsub = build_unsubscribe_url(email)
        subject, text_body, html_body = render_digest_email(custom_digest, unsub)
        try:
            await run_in_threadpool(_send_smtp_message, cfg, email, subject, text_body, html_body)
            sent += 1
        except Exception:
            failed += 1

    return {"ok": True, "configured": True, "sent": sent, "failed": failed}


def collect_due_followups(account_rows: list[dict], today: date | None = None, window_days: int = 3) -> list[dict]:
    """Return verified-email reminder payloads for applications with follow-up dates due within window_days."""
    ref_day = today or datetime.now(timezone.utc).date()
    cutoff = ref_day + timedelta(days=window_days)
    reminders = []
    for row in account_rows:
        email = (row.get("email") or "").strip().lower()
        if not email:
            continue
        apps = row.get("applications")
        if isinstance(apps, str):
            apps = json.loads(apps)
        details = row.get("application_details")
        if isinstance(details, str):
            details = json.loads(details)
        if not isinstance(apps, dict) or not isinstance(details, dict):
            continue
        due_items = []
        for job_id, d in details.items():
            if not isinstance(d, dict):
                continue
            status = str(apps.get(job_id) or "")
            if status in {"rejected", "dismissed"}:
                continue
            raw_date = d.get("follow_up")
            if not raw_date:
                continue
            try:
                fu_date = date.fromisoformat(str(raw_date)[:10])
            except ValueError:
                continue
            if ref_day <= fu_date <= cutoff:
                custom = d.get("custom_job") or {}
                due_items.append({
                    "job_id": job_id,
                    "title": custom.get("title") or job_id,
                    "company": custom.get("company") or "Tracked Employer",
                    "follow_up": fu_date.isoformat(),
                    "next_action": d.get("next_action") or "Review application status",
                })
        if due_items:
            due_items.sort(key=lambda x: x["follow_up"])
            reminders.append({"email": email, "items": due_items})
    return reminders


def render_followup_reminder_email(items: list[dict]) -> tuple[str, str, str]:
    subject = f"workBee Pipeline Reminder: {len(items)} upcoming follow-up(s)"
    text_lines = [subject, "=" * len(subject), ""]
    html_items = []
    for item in items:
        text_lines.append(f"- {item['follow_up']}: {item['company']} - {item['title']} ({item['next_action']})")
        html_items.append(
            f"<li style='margin-bottom:8px;'><strong>{html.escape(item['follow_up'])}</strong>: "
            f"{html.escape(item['company'])} &mdash; {html.escape(item['title'])} "
            f"<span style='color:#475569;'>({html.escape(item['next_action'])})</span></li>"
        )
    html_body = (
        f"<div style='font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;color:#0F172A;'>"
        f"<h2>Upcoming Application Follow-Ups</h2>"
        f"<ul style='padding-left:20px;'>{''.join(html_items)}</ul>"
        f"<p><a href='/account#pipeline'>Open your Application Pipeline</a></p></div>"
    )
    return subject, "\n".join(text_lines), html_body


@router.post("/api/careers/reminders/send")
async def send_followup_reminders(request: Request):
    """Send pipeline follow-up reminders to accounts with verified email addresses."""
    cron_secret = (os.getenv("WORKBEE_DIGEST_SECRET") or "").strip()
    provided = (request.headers.get("x-workbee-cron-secret") or "").strip()
    if cron_secret:
        if not hmac.compare_digest(cron_secret, provided):
            raise HTTPException(403, "Invalid reminder trigger secret.")
    else:
        from hives.careers.accounts import same_origin
        same_origin(request)

    if not _smtp_config():
        return {"ok": False, "configured": False, "sent": 0, "failed": 0, "reason": "SMTP is not configured (set WORKBEE_SMTP_HOST)."}

    async with connection() as conn:
        rows = await conn.fetch(
            "SELECT email, applications, application_details FROM career_accounts WHERE email_verified = true AND email IS NOT NULL"
        )

    due = collect_due_followups([dict(r) for r in rows])
    sent = 0
    failed = 0
    for entry in due:
        subject, text_body, html_body = render_followup_reminder_email(entry["items"])
        try:
            if await send_html_email(entry["email"], subject, text_body, html_body):
                sent += 1
        except Exception:
            failed += 1
    return {"ok": True, "configured": True, "sent": sent, "failed": failed, "accounts_due": len(due)}
