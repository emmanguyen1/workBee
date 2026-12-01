"""Cron-friendly runner for dispatching the weekly workBee drop alert digest."""
import asyncio
import json
import os
import sys
from hives.careers.subscriptions import (
    _smtp_config,
    _send_smtp_message,
    build_unsubscribe_url,
    connection,
    digest_preview,
    render_digest_email,
)


async def run_digest() -> dict:
    cfg = _smtp_config()
    if not cfg:
        return {"ok": False, "configured": False, "sent": 0, "reason": "WORKBEE_SMTP_HOST is not set."}

    digest = await digest_preview()
    if not digest.get("featured_drops"):
        return {"ok": True, "configured": True, "sent": 0, "reason": "No open drops found."}

    async with connection() as conn:
        rows = await conn.fetch("SELECT email FROM career_subscriptions WHERE active = true")

    sent = 0
    failed = 0
    for row in rows:
        email = row["email"]
        subject, text_body, html_body = render_digest_email(digest, build_unsubscribe_url(email))
        try:
            await asyncio.to_thread(_send_smtp_message, cfg, email, subject, text_body, html_body)
            sent += 1
        except Exception:
            failed += 1
    return {"ok": True, "configured": True, "sent": sent, "failed": failed}


def main() -> int:
    result = asyncio.run(run_digest())
    print(json.dumps(result))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    if os.getenv("WORKBEE_DIGEST_DRY_RUN") == "1":
        print(json.dumps({"ok": True, "dry_run": True}))
        sys.exit(0)
    sys.exit(main())
