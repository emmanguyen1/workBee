"""Cron-friendly runner for sending pipeline follow-up reminders to verified accounts."""
import asyncio
import json
import sys
from hives.careers.subscriptions import (
    _smtp_config,
    collect_due_followups,
    connection,
    render_followup_reminder_email,
    send_html_email,
)


async def run_reminders() -> dict:
    if not _smtp_config():
        return {"ok": False, "configured": False, "sent": 0, "reason": "WORKBEE_SMTP_HOST is not set."}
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


if __name__ == "__main__":
    result = asyncio.run(run_reminders())
    print(json.dumps(result))
    sys.exit(0 if result.get("ok") else 1)
