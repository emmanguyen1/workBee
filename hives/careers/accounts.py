"""Local sessions and private state; provider identities are handled in oauth.py."""
import base64
import hashlib
import html
import json
import os
import re
import secrets
import uuid
from datetime import date, datetime, timezone
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, SecretStr
from starlette.concurrency import run_in_threadpool

from core import db
from hives.careers.matching import Profile
from hives.careers.preferences import MultiPreferences
from hives.careers.taxonomy import FIELDS

router = APIRouter(prefix="/api/account")
COOKIE = "hivework_session"
PRIVATE = {"Cache-Control": "no-store"}
STAGES = Literal["", "saved", "preparing", "applied", "interview", "offer", "rejected", "dismissed"]


async def initialize(conn):
    await conn.execute("""
        CREATE TABLE IF NOT EXISTS career_accounts (
            id BIGSERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
            profile JSONB NOT NULL DEFAULT '{}'::jsonb, preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
            applications JSONB NOT NULL DEFAULT '{}'::jsonb, revision INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE career_accounts ADD COLUMN IF NOT EXISTS identity JSONB NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE career_accounts ADD COLUMN IF NOT EXISTS application_details JSONB NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE career_accounts ADD COLUMN IF NOT EXISTS email TEXT;
        ALTER TABLE career_accounts ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE career_accounts ADD COLUMN IF NOT EXISTS apply_materials JSONB NOT NULL DEFAULT '{}'::jsonb;
        CREATE TABLE IF NOT EXISTS career_email_tokens (
            token_hash TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL REFERENCES career_accounts(id) ON DELETE CASCADE,
            purpose TEXT NOT NULL,
            email TEXT NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS career_sessions (
            token_hash TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES career_accounts(id) ON DELETE CASCADE,
            expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days'
        );
        CREATE TABLE IF NOT EXISTS career_auth_attempts (
            key TEXT PRIMARY KEY, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), attempts INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS career_practice_history (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL REFERENCES career_accounts(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            job_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            company TEXT NOT NULL,
            industry TEXT NOT NULL DEFAULT '',
            score INTEGER,
            summary JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS career_practice_history_user_idx ON career_practice_history(user_id, created_at DESC);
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
        raise HTTPException(503, "Account storage is unavailable. Please retry shortly.", headers=PRIVATE) from exc
    finally:
        if conn:
            await conn.close()


def same_origin(request):
    origin = request.headers.get("origin")
    expected = str(request.base_url).rstrip("/")
    if origin:
        norm_origin = origin.replace("localhost", "127.0.0.1")
        norm_expected = expected.replace("localhost", "127.0.0.1")
        if norm_origin != norm_expected:
            raise HTTPException(403, "Account changes must come from this site.", headers=PRIVATE)
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Account changes must come from this site.", headers=PRIVATE)


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def verify_password(password, encoded):
    try:
        algorithm, salt, _ = encoded.split("$")
        if algorithm != "scrypt":
            return False
        return secrets.compare_digest(hash_password(password, base64.b64decode(salt, validate=True)), encoded)
    except (ValueError, TypeError):
        return False


DUMMY_HASH = hash_password("a-dummy-password-never-used", b"0" * 16)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def json_value(value):
    return json.loads(value) if isinstance(value, str) else value


def state(row):
    return {"user": {"username": row["username"], **json_value(row["identity"])}, "profile": json_value(row["profile"]),
            "preferences": json_value(row["preferences"]), "applications": json_value(row["applications"]), "revision": row["revision"]}


async def user(conn, request, required=True):
    token = request.cookies.get(COOKIE, "")
    row = None
    if re.fullmatch(r"[A-Za-z0-9_-]{40,100}", token):
        row = await conn.fetchrow("""SELECT a.* FROM career_accounts a JOIN career_sessions s ON s.user_id=a.id
            WHERE s.token_hash=$1 AND s.expires_at > now()""", token_hash(token))
    if required and row is None:
        raise HTTPException(401, "Sign in to save account changes.", headers=PRIVATE)
    return row


async def throttle(conn, request, action, username=""):
    host = request.client.host if request.client else "unknown"
    # Hashed rate-limit identifiers; no raw IP addresses or usernames in this table.
    key = token_hash(action + ":" + host + ":" + username)
    attempts = await conn.fetchval("""INSERT INTO career_auth_attempts(key) VALUES ($1)
        ON CONFLICT(key) DO UPDATE SET
          attempts=CASE WHEN career_auth_attempts.started_at < now()-interval '15 minutes' THEN 1 ELSE career_auth_attempts.attempts+1 END,
          started_at=CASE WHEN career_auth_attempts.started_at < now()-interval '15 minutes' THEN now() ELSE career_auth_attempts.started_at END
        RETURNING attempts""", key)
    if attempts > (10 if action == "login" else 5):
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes.", headers={**PRIVATE, "Retry-After": "900"})
    return key


async def create_session(conn, request, response, user_id):
    old = request.cookies.get(COOKIE)
    if old:
        await conn.execute("DELETE FROM career_sessions WHERE token_hash=$1", token_hash(old))
    token = secrets.token_urlsafe(32)
    await conn.execute("DELETE FROM career_sessions WHERE expires_at < now()")
    await conn.execute("DELETE FROM career_auth_attempts WHERE started_at < now()-interval '1 day'")
    await conn.execute("INSERT INTO career_sessions(token_hash,user_id) VALUES ($1,$2)", token_hash(token), user_id)
    secure = request.url.scheme == "https" or os.getenv("CAREERS_COOKIE_SECURE", "false").lower() == "true" or os.getenv("WORKBEE_PUBLIC_URL", "").startswith("https://")
    response.set_cookie(COOKIE, token, max_age=30 * 86400, httponly=True, secure=secure, samesite="lax", path="/")
    response.headers.update(PRIVATE)


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: SecretStr


class Preferences(MultiPreferences):
    include_community: bool = False
    include_stale: bool = True
    program_status: Literal["all", "application_window", "watch"] = "all"
    opportunity_type: Literal["all", "internship", "job", "research", "lab", "program"] = "all"
    query: str = Field(default="", max_length=200)
    role_type: str = Field(default="early_career", pattern="^(early_career|internship|new_grad|entry_level|apprenticeship|other|all)$")
    career_field: str = Field(default="all", pattern="^(all|" + "|".join(FIELDS) + ")$")
    location: str = Field(default="", max_length=150)
    country: str = Field(default="", max_length=10)
    region: str = Field(default="", max_length=10)
    workplace: str = Field(default="all", pattern="^(all|remote|hybrid|onsite|unspecified)$")
    company: str = Field(default="", max_length=100)
    sort: str = Field(default="fit", pattern="^(fit|relevance|newest|deadline|company)$")
    student_year: Literal["all", "incoming", "first", "second"] = "all"
    comparable_only: bool = False


class Identity(BaseModel):
    display_name: str = Field(default="", max_length=80)
    school: str = Field(default="", max_length=120)
    headline: str = Field(default="", max_length=160)
    mascot: str = Field(default="scholar", max_length=50)
    custom_avatar: str = Field(default="", max_length=400000)


class SavedState(BaseModel):
    identity: Identity | None = None
    profile: Profile
    preferences: Preferences
    revision: int = Field(ge=0)


class Application(BaseModel):
    status: STAGES


@router.post("/register")
async def register(data: Credentials, request: Request, response: Response):
    same_origin(request)
    password = data.password.get_secret_value()
    if not 12 <= len(password) <= 128:
        raise HTTPException(400, "Use a password between 12 and 128 characters.", headers=PRIVATE)
    async with connection() as conn:
        await throttle(conn, request, "register")
        encoded = await run_in_threadpool(hash_password, password)
        row = await conn.fetchrow("""INSERT INTO career_accounts(username,password_hash) VALUES ($1,$2)
            ON CONFLICT(username) DO NOTHING RETURNING *""", data.username.lower(), encoded)
        if row is None:
            raise HTTPException(409, "That username is already taken.", headers=PRIVATE)
        await create_session(conn, request, response, row["id"])
        return state(row)


@router.post("/login")
async def login(data: Credentials, request: Request, response: Response):
    same_origin(request)
    password = data.password.get_secret_value()
    if len(password) > 128:
        raise HTTPException(401, "Incorrect username or password.", headers=PRIVATE)
    async with connection() as conn:
        key = await throttle(conn, request, "login", data.username.lower())
        row = await conn.fetchrow("SELECT * FROM career_accounts WHERE username=$1", data.username.lower())
        valid = await run_in_threadpool(verify_password, password, row["password_hash"] if row and row["password_hash"] else DUMMY_HASH)
        if not row or not row["password_hash"] or not valid:
            raise HTTPException(401, "Incorrect username or password.", headers=PRIVATE)
        await conn.execute("DELETE FROM career_auth_attempts WHERE key=$1", key)
        await create_session(conn, request, response, row["id"])
        return state(row)


@router.get("/session")
async def session(request: Request, response: Response):
    response.headers.update(PRIVATE)
    async with connection() as conn:
        row = await user(conn, request, required=False)
        return state(row) if row else {"user": None}


@router.post("/logout")
async def logout(request: Request, response: Response):
    same_origin(request)
    async with connection() as conn:
        await conn.execute("DELETE FROM career_sessions WHERE token_hash=$1", token_hash(request.cookies.get(COOKIE, "")))
    response.delete_cookie(COOKIE, path="/")
    response.headers.update(PRIVATE)
    return {"user": None}


@router.put("/state")
async def save_state(data: SavedState, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        row = await conn.fetchrow("""UPDATE career_accounts SET profile=$2::jsonb, preferences=$3::jsonb, identity=COALESCE($5::jsonb,identity), revision=revision+1
            WHERE id=$1 AND revision=$4 RETURNING *""", account["id"], data.profile.model_dump_json(), data.preferences.model_dump_json(), data.revision, data.identity.model_dump_json() if data.identity else None)
        if row is None:
            raise HTTPException(409, "Your account changed in another tab or device. Reload account data before saving.", headers=PRIVATE)
        return state(row)


@router.put("/applications/{job_id:path}")
async def save_application(job_id: str, data: Application, request: Request, response: Response):
    same_origin(request)
    if not re.fullmatch(r"[A-Za-z0-9_:.-]{1,200}", job_id):
        raise HTTPException(400, "Invalid job identifier.", headers=PRIVATE)
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        applications = json_value(account["applications"])
        if data.status and job_id not in applications and len(applications) >= 2000:
            raise HTTPException(400, "You can save up to 2,000 application statuses.", headers=PRIVATE)
        if data.status:
            await conn.execute("UPDATE career_accounts SET applications=applications || jsonb_build_object($2::text,$3::text) WHERE id=$1", account["id"], job_id, data.status)
        else:
            await conn.execute("UPDATE career_accounts SET applications=applications-$2::text, application_details=application_details-$2::text WHERE id=$1", account["id"], job_id)
        return {"job_id": job_id, "status": data.status}


@router.delete("/applications/{job_id:path}")
async def delete_application(job_id: str, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    if not re.fullmatch(r"[A-Za-z0-9_:.-]{1,200}", job_id):
        raise HTTPException(400, "Invalid job identifier.", headers=PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        await conn.execute(
            "UPDATE career_accounts SET applications=applications-$2::text, application_details=application_details-$2::text WHERE id=$1",
            account["id"],
            job_id,
        )
    return {"ok": True, "job_id": job_id}


class BulkApplicationUpdate(BaseModel):
    job_ids: list[str] = Field(min_length=1, max_length=100)
    status: STAGES


@router.patch("/applications/bulk")
async def bulk_update_applications(data: BulkApplicationUpdate, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    valid_ids = [jid for jid in data.job_ids if re.fullmatch(r"[A-Za-z0-9_:.-]{1,200}", jid)]
    if not valid_ids:
        raise HTTPException(400, "No valid job identifiers provided.", headers=PRIVATE)
    async with connection() as conn:
        async with conn.transaction():
            account = await user(conn, request)
            apps = dict(json_value(account["applications"]))
            details = dict(json_value(account["application_details"]))
            for jid in valid_ids:
                if data.status:
                    apps[jid] = data.status
                else:
                    apps.pop(jid, None)
                    details.pop(jid, None)
            if len(apps) > 2000:
                raise HTTPException(400, "Application limit reached.", headers=PRIVATE)
            await conn.execute(
                "UPDATE career_accounts SET applications=$2::jsonb, application_details=$3::jsonb WHERE id=$1",
                account["id"],
                json.dumps(apps),
                json.dumps(details),
            )
    return {"ok": True, "updated": len(valid_ids), "status": data.status}


@router.get("/pipeline/summary")
async def pipeline_summary(request: Request, response: Response):
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
    apps = json_value(account["applications"])
    details = json_value(account["application_details"])
    stages = {s: 0 for s in ("saved", "preparing", "applied", "interview", "offer", "rejected", "dismissed")}
    for st in apps.values():
        if st in stages:
            stages[st] += 1
    submitted = stages["applied"] + stages["interview"] + stages["offer"] + stages["rejected"]
    responded = stages["interview"] + stages["offer"] + stages["rejected"]
    today = datetime.now(timezone.utc).date()
    due_followups = 0
    for jid, d in details.items():
        if not isinstance(d, dict) or apps.get(jid) in {"rejected", "dismissed"}:
            continue
        raw_fu = d.get("follow_up")
        if raw_fu:
            try:
                fu = date.fromisoformat(str(raw_fu)[:10])
                if 0 <= (fu - today).days <= 3:
                    due_followups += 1
            except ValueError:
                pass
    return {
        "total": len(apps),
        "total_active": len(apps) - stages["rejected"] - stages["dismissed"],
        "stages": stages,
        "response_rate_pct": round((responded / submitted) * 100) if submitted else 0,
        "interview_rate_pct": round(((stages["interview"] + stages["offer"]) / submitted) * 100) if submitted else 0,
        "due_followups": due_followups,
    }


@router.get('/applications')
async def saved_applications(request: Request,response: Response):
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account=await user(conn,request)
        applications=json_value(account['applications'])
        rows=await conn.fetch('SELECT id,data,open,last_seen FROM career_jobs WHERE id=ANY($1::text[])',list(applications))
        found={}
        for row in rows:
            job=json_value(row['data'])
            facts=job.get('facts') or {}
            deadline=job.get('deadline_info',{}).get('date') or job.get('deadline')
            found[row['id']]={
                'id':row['id'],
                'title':job.get('title','Saved opportunity'),
                'company':job.get('company','Employer'),
                'apply_url':job.get('apply_url'),
                'open':row['open'],
                'last_seen':row['last_seen'].isoformat(),
                'locations':job.get('locations') or ([job.get('location')] if job.get('location') else []),
                'workplace':job.get('workplace','unspecified'),
                'deadline_date':deadline,
                'pay_quote':facts.get('pay_quote',''),
            }
        details=json_value(account['application_details'])
        app_list=[]
        for id, status in applications.items():
            if id in found:
                item = found[id]
            elif id.startswith('custom:') and details.get(id, {}).get('custom_job'):
                item = details[id]['custom_job']
            else:
                item = {'id': id, 'title': 'Archived saved opportunity', 'company': 'Posting unavailable', 'open': False}
            app_list.append({**item, 'status': status, 'details': details.get(id, {'notes':'','next_action':'','follow_up':None,'revision':0})})
        counts={'total':len(applications)}
        for st in applications.values():
            counts[st]=counts.get(st,0)+1
        return {'applications':app_list,'summary':counts}


class CustomApplication(BaseModel):
    title: str = Field(min_length=1, max_length=150)
    company: str = Field(min_length=1, max_length=100)
    status: Literal['saved', 'preparing', 'applied', 'interview', 'offer', 'rejected', 'dismissed'] = 'applied'
    apply_url: str = Field(default='', max_length=500)
    location: str = Field(default='', max_length=100)
    pay_quote: str = Field(default='', max_length=100)
    deadline_date: str = Field(default='', max_length=20)
    notes: str = Field(default='', max_length=3000)


@router.post('/applications/custom')
async def add_custom_application(data: CustomApplication, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    custom_id = f"custom:{uuid.uuid4().hex[:12]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    custom_meta = {
        'id': custom_id,
        'title': data.title.strip(),
        'company': data.company.strip(),
        'apply_url': data.apply_url.strip(),
        'open': True,
        'last_seen': now_iso,
        'locations': [data.location.strip()] if data.location.strip() else [],
        'workplace': 'unspecified',
        'deadline_date': data.deadline_date.strip() or None,
        'pay_quote': data.pay_quote.strip(),
    }
    initial_details = {
        'notes': data.notes.strip(),
        'next_action': '',
        'follow_up': None,
        'revision': 1,
        'custom_job': custom_meta,
    }
    async with connection() as conn:
        async with conn.transaction():
            account = await user(conn, request)
            applications = json_value(account['applications'])
            if len(applications) >= 2000:
                raise HTTPException(400, "Application limit reached.", headers=PRIVATE)
            await conn.execute("UPDATE career_accounts SET applications=applications || jsonb_build_object($2::text, $3::text), application_details=application_details || jsonb_build_object($2::text, $4::jsonb) WHERE id=$1",
                               account["id"], custom_id, data.status, json.dumps(initial_details))
    return {'id': custom_id, 'status': data.status, 'job': custom_meta}


class ApplicationDetails(BaseModel):
    notes: str = Field(default="",max_length=3000)
    next_action: str = Field(default="",max_length=200)
    follow_up: date | None = None
    revision: int = Field(ge=0)


@router.put('/application-details/{job_id:path}')
async def save_application_details(job_id: str,data: ApplicationDetails,request: Request,response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    if not re.fullmatch(r"[A-Za-z0-9_:.-]{1,200}",job_id):
        raise HTTPException(400,"Invalid job identifier.",headers=PRIVATE)
    async with connection() as conn:
        async with conn.transaction():
            account=await user(conn,request)
            row=await conn.fetchrow('SELECT applications,application_details FROM career_accounts WHERE id=$1 FOR UPDATE',account['id'])
            if job_id not in json_value(row['applications']):
                raise HTTPException(404,'Save this opportunity before adding a next step.',headers=PRIVATE)
            current=json_value(row['application_details']).get(job_id,{})
            if data.revision!=current.get('revision',0):
                raise HTTPException(409,'These notes changed elsewhere. Reload saved applications before editing.',headers=PRIVATE)
            value=data.model_dump(mode='json');value['revision']+=1
            if 'custom_job' in current:
                value['custom_job'] = current['custom_job']
            await conn.execute('UPDATE career_accounts SET application_details=application_details || jsonb_build_object($2::text,$3::jsonb) WHERE id=$1',account['id'],job_id,json.dumps(value))
            return value


class PracticeHistoryEntry(BaseModel):
    kind: Literal["interview", "prep", "sandbox"]
    job_id: str = Field(default="", max_length=200)
    title: str = Field(min_length=1, max_length=200)
    company: str = Field(min_length=1, max_length=120)
    industry: str = Field(default="", max_length=80)
    score: int | None = Field(default=None, ge=0, le=100)
    summary: dict = Field(default_factory=dict)


async def record_practice_history(request: Request, entry: PracticeHistoryEntry) -> dict | None:
    """Best-effort persistence of practice/prep sessions for signed-in users."""
    if not request.cookies.get(COOKIE):
        return None
    try:
        async with connection() as conn:
            account = await user(conn, request)
            row = await conn.fetchrow(
                """
                INSERT INTO career_practice_history (user_id, kind, job_id, title, company, industry, score, summary)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
                RETURNING id, kind, job_id, title, company, industry, score, summary, created_at
                """,
                account["id"],
                entry.kind,
                entry.job_id,
                entry.title,
                entry.company,
                entry.industry,
                entry.score,
                json.dumps(entry.summary),
            )
            return {
                "id": row["id"],
                "kind": row["kind"],
                "job_id": row["job_id"],
                "title": row["title"],
                "company": row["company"],
                "industry": row["industry"],
                "score": row["score"],
                "summary": json_value(row["summary"]),
                "created_at": row["created_at"].isoformat(),
            }
    except Exception:
        return None


@router.get("/practice-history")
async def list_practice_history(request: Request, response: Response):
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        rows = await conn.fetch(
            """
            SELECT id, kind, job_id, title, company, industry, score, summary, created_at
            FROM career_practice_history
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 25
            """,
            account["id"],
        )
        items = [
            {
                "id": r["id"],
                "kind": r["kind"],
                "job_id": r["job_id"],
                "title": r["title"],
                "company": r["company"],
                "industry": r["industry"],
                "score": r["score"],
                "summary": json_value(r["summary"]),
                "created_at": r["created_at"].isoformat(),
            }
            for r in rows
        ]
        return {"items": items}


@router.post("/practice-history", status_code=201)
async def create_practice_history(entry: PracticeHistoryEntry, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        row = await conn.fetchrow(
            """
            INSERT INTO career_practice_history (user_id, kind, job_id, title, company, industry, score, summary)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
            RETURNING id, kind, job_id, title, company, industry, score, summary, created_at
            """,
            account["id"],
            entry.kind,
            entry.job_id,
            entry.title,
            entry.company,
            entry.industry,
            entry.score,
            json.dumps(entry.summary),
        )
        return {
            "id": row["id"],
            "kind": row["kind"],
            "job_id": row["job_id"],
            "title": row["title"],
            "company": row["company"],
            "industry": row["industry"],
            "score": row["score"],
            "summary": json_value(row["summary"]),
            "created_at": row["created_at"].isoformat(),
        }


EMAIL_ADDR_RE = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")


class EmailVerificationRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=16, max_length=256)
    new_password: SecretStr = Field(min_length=12, max_length=128)


@router.post("/email/request-verification")
async def request_email_verification(data: EmailVerificationRequest, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    normalized = data.email.strip().lower()
    if not EMAIL_ADDR_RE.match(normalized):
        raise HTTPException(422, "Please enter a valid email address.", headers=PRIVATE)

    raw_token = secrets.token_urlsafe(32)
    hashed = token_hash(raw_token)
    async with connection() as conn:
        account = await user(conn, request)
        await throttle(conn, request, "verify_email", normalized)
        await conn.execute("DELETE FROM career_email_tokens WHERE user_id = $1 AND purpose = 'verify_email'", account["id"])
        await conn.execute(
            """
            INSERT INTO career_email_tokens (token_hash, user_id, purpose, email, expires_at)
            VALUES ($1, $2, 'verify_email', $3, now() + interval '24 hours')
            """,
            hashed,
            account["id"],
            normalized,
        )

    root = (os.getenv("WORKBEE_PUBLIC_URL") or str(request.base_url)).rstrip("/")
    verify_url = f"{root}/api/account/email/verify?token={raw_token}"
    from hives.careers.subscriptions import send_html_email
    sent = await send_html_email(
        normalized,
        "Verify your workBee account email",
        f"Verify your email by visiting: {verify_url}",
        f"<p>Verify your workBee account email by clicking <a href='{html.escape(verify_url, quote=True)}'>this link</a>.</p>",
    )
    return {
        "ok": True,
        "sent": sent,
        "email": normalized,
        "message": "Verification email sent." if sent else "Verification link generated (SMTP not configured).",
    }


@router.get("/email/verify", response_class=HTMLResponse)
async def verify_email(token: str = Query(..., min_length=16, max_length=256)):
    hashed = token_hash(token.strip())
    async with connection() as conn:
        async with conn.transaction():
            row = await conn.fetchrow(
                """
                SELECT user_id, email
                FROM career_email_tokens
                WHERE token_hash = $1 AND purpose = 'verify_email' AND expires_at > now()
                FOR UPDATE
                """,
                hashed,
            )
            if not row:
                raise HTTPException(400, "Invalid or expired verification link.")
            await conn.execute(
                "UPDATE career_accounts SET email = $2, email_verified = true WHERE id = $1",
                row["user_id"],
                row["email"],
            )
            await conn.execute("DELETE FROM career_email_tokens WHERE token_hash = $1", hashed)

    safe_email = html.escape(row["email"])
    return HTMLResponse(
        f"<!doctype html><html><head><meta charset='utf-8'><title>Email Verified - workBee</title></head>"
        f"<body style='font-family:system-ui,sans-serif;max-width:520px;margin:4rem auto;padding:1.5rem;'>"
        f"<h1>Email verified</h1>"
        f"<p><strong>{safe_email}</strong> is now verified for your workBee account.</p>"
        f"<p><a href='/account'>Return to My account</a></p></body></html>"
    )


@router.post("/password/request-reset")
async def request_password_reset(data: PasswordResetRequest, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    normalized = data.email.strip().lower()
    if not EMAIL_ADDR_RE.match(normalized):
        raise HTTPException(422, "Please enter a valid email address.", headers=PRIVATE)

    raw_token = secrets.token_urlsafe(32)
    hashed = token_hash(raw_token)
    sent = False
    async with connection() as conn:
        await throttle(conn, request, "reset_password", normalized)
        account = await conn.fetchrow(
            "SELECT id, email FROM career_accounts WHERE email = $1 AND email_verified = true",
            normalized,
        )
        if account:
            await conn.execute("DELETE FROM career_email_tokens WHERE user_id = $1 AND purpose = 'reset_password'", account["id"])
            await conn.execute(
                """
                INSERT INTO career_email_tokens (token_hash, user_id, purpose, email, expires_at)
                VALUES ($1, $2, 'reset_password', $3, now() + interval '1 hour')
                """,
                hashed,
                account["id"],
                normalized,
            )

    if account:
        root = (os.getenv("WORKBEE_PUBLIC_URL") or str(request.base_url)).rstrip("/")
        reset_url = f"{root}/account?reset_token={raw_token}"
        from hives.careers.subscriptions import send_html_email
        sent = await send_html_email(
            normalized,
            "Reset your workBee password",
            f"Reset your password using this token or link (valid 1 hour): {reset_url}",
            f"<p>Reset your workBee password (valid 1 hour): <a href='{html.escape(reset_url, quote=True)}'>Reset Password</a></p>",
        )

    return {
        "ok": True,
        "sent": sent,
        "message": "If a verified account exists for that email, a reset link has been sent.",
    }


@router.post("/password/reset")
async def confirm_password_reset(data: PasswordResetConfirm, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    hashed = token_hash(data.token.strip())
    new_hash = await run_in_threadpool(hash_password, data.new_password.get_secret_value())
    async with connection() as conn:
        async with conn.transaction():
            row = await conn.fetchrow(
                """
                SELECT user_id
                FROM career_email_tokens
                WHERE token_hash = $1 AND purpose = 'reset_password' AND expires_at > now()
                FOR UPDATE
                """,
                hashed,
            )
            if not row:
                raise HTTPException(400, "Invalid or expired password reset token.", headers=PRIVATE)
            await conn.execute("UPDATE career_accounts SET password_hash = $2 WHERE id = $1", row["user_id"], new_hash)
            await conn.execute("DELETE FROM career_sessions WHERE user_id = $1", row["user_id"])
            await conn.execute("DELETE FROM career_email_tokens WHERE token_hash = $1", hashed)
    return {"ok": True, "message": "Password updated. Please sign in with your new password."}


class ApplyMaterials(BaseModel):
    applicant_name: str = Field(default="", max_length=120)
    applicant_email: str = Field(default="", max_length=254)
    phone: str = Field(default="", max_length=40)
    work_authorization: str = Field(default="", max_length=100)
    portfolio_url: str = Field(default="", max_length=500)
    default_note: str = Field(default="", max_length=1000)


@router.get("/apply-materials")
async def get_apply_materials(request: Request, response: Response):
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        row = await conn.fetchrow("SELECT apply_materials, identity, email FROM career_accounts WHERE id=$1", account["id"])
    materials = json_value(row["apply_materials"]) if row and "apply_materials" in row else {}
    ident = json_value(row["identity"]) if row and "identity" in row else json_value(account["identity"])
    return {
        "applicant_name": materials.get("applicant_name") or ident.get("display_name") or "",
        "applicant_email": materials.get("applicant_email") or (row["email"] if row and row.get("email") else "") or "",
        "phone": materials.get("phone") or "",
        "work_authorization": materials.get("work_authorization") or "",
        "portfolio_url": materials.get("portfolio_url") or "",
        "default_note": materials.get("default_note") or "",
    }


@router.put("/apply-materials")
async def save_apply_materials(data: ApplyMaterials, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    email = data.applicant_email.strip().lower()
    if email and not EMAIL_ADDR_RE.match(email):
        raise HTTPException(422, "Please enter a valid applicant email address.", headers=PRIVATE)
    payload = {
        "applicant_name": data.applicant_name.strip(),
        "applicant_email": email,
        "phone": data.phone.strip(),
        "work_authorization": data.work_authorization.strip(),
        "portfolio_url": data.portfolio_url.strip(),
        "default_note": data.default_note.strip(),
    }
    async with connection() as conn:
        account = await user(conn, request)
        await conn.execute(
            "UPDATE career_accounts SET apply_materials = $2::jsonb WHERE id = $1",
            account["id"],
            json.dumps(payload),
        )
    return {"ok": True, **payload}


@router.delete("/practice-history/{entry_id}")
async def delete_practice_history(entry_id: int, request: Request, response: Response):
    same_origin(request)
    response.headers.update(PRIVATE)
    async with connection() as conn:
        account = await user(conn, request)
        deleted = await conn.fetchval(
            "DELETE FROM career_practice_history WHERE id = $1 AND user_id = $2 RETURNING id",
            entry_id,
            account["id"],
        )
    if not deleted:
        raise HTTPException(404, "Practice history entry not found.", headers=PRIVATE)
    return {"ok": True, "id": entry_id}
