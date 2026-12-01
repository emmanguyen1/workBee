"""Real SQL (SQLite) and Python algorithm execution engine for the workBee Technical Sandbox."""
import ast
import json
import sqlite3
import subprocess
import sys
import time
from typing import Any
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/careers/sandbox", tags=["sandbox"])

ALLOWED_SQL_ACTIONS = {
    sqlite3.SQLITE_SELECT,
    sqlite3.SQLITE_READ,
    sqlite3.SQLITE_FUNCTION,
}
if hasattr(sqlite3, "SQLITE_RECURSIVE"):
    ALLOWED_SQL_ACTIONS.add(sqlite3.SQLITE_RECURSIVE)

ALLOWED_PYTHON_IMPORTS = {
    "collections",
    "math",
    "heapq",
    "bisect",
    "itertools",
    "functools",
    "typing",
    "dataclasses",
    "time",
    "datetime",
}
FORBIDDEN_PYTHON_CALLS = {"open", "eval", "exec", "compile", "__import__", "input", "breakpoint"}


class SandboxRunRequest(BaseModel):
    challenge_id: str = Field(min_length=1, max_length=64)
    code: str = Field(min_length=1, max_length=10000)


def _sql_authorizer(action: int, arg1: Any, arg2: Any, db_name: Any, trigger_name: Any) -> int:
    if action in ALLOWED_SQL_ACTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def _seed_compensation_db(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE departments (id INTEGER PRIMARY KEY, department_name TEXT NOT NULL);
        CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT NOT NULL, department_id INTEGER NOT NULL, salary REAL NOT NULL);
        INSERT INTO departments (id, department_name) VALUES
            (1, 'Infrastructure Engineering'),
            (2, 'Machine Learning & AI'),
            (3, 'Product Design'),
            (4, 'Data Analytics');
        INSERT INTO employees (id, name, department_id, salary) VALUES
            (1, 'Alice', 1, 175000),
            (2, 'Bob', 1, 170000),
            (3, 'Carol', 1, 172500),
            (4, 'Dave', 2, 168200),
            (5, 'Eve', 2, 168200),
            (6, 'Frank', 3, 142000),
            (7, 'Grace', 3, 142000),
            (8, 'Heidi', 4, 138500);
    """)


def _seed_retention_db(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE interns (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            school TEXT NOT NULL,
            cohort TEXT NOT NULL,
            received_offer INTEGER NOT NULL
        );
        INSERT INTO interns (id, name, school, cohort, received_offer) VALUES
            (1, 'Maya', 'University of South Florida', 'Summer 2026', 1),
            (2, 'Liam', 'University of South Florida', 'Summer 2026', 1),
            (3, 'Noah', 'University of South Florida', 'Summer 2026', 1),
            (4, 'Aria', 'University of South Florida', 'Summer 2026', 1),
            (5, 'Ethan', 'UC Berkeley', 'Summer 2026', 1),
            (6, 'Zoe', 'UC Berkeley', 'Summer 2026', 1),
            (7, 'Lucas', 'UC Berkeley', 'Summer 2026', 1),
            (8, 'Chloe', 'UC Berkeley', 'Summer 2026', 1),
            (9, 'Mason', 'UC Berkeley', 'Summer 2026', 1),
            (10, 'Lily', 'UC Berkeley', 'Summer 2026', 0),
            (11, 'Aiden', 'Georgia Tech', 'Summer 2026', 1),
            (12, 'Ella', 'Georgia Tech', 'Summer 2026', 1),
            (13, 'Leo', 'Georgia Tech', 'Summer 2026', 1),
            (14, 'Nora', 'Georgia Tech', 'Summer 2026', 1),
            (15, 'Owen', 'Georgia Tech', 'Summer 2026', 0),
            (16, 'Sam', 'MIT', 'Summer 2026', 1),
            (17, 'Kim', 'Stanford', 'Fall 2025', 1);
    """)


def _seed_funnel_db(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE funnel_events (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            stage TEXT NOT NULL
        );
        INSERT INTO funnel_events (id, user_id, stage) VALUES
            (1, 101, 'signup'), (2, 101, 'profile'), (3, 101, 'applied'),
            (4, 102, 'signup'), (5, 102, 'profile'),
            (6, 103, 'signup'), (7, 103, 'profile'), (8, 103, 'applied'),
            (9, 104, 'signup'),
            (10, 105, 'signup'), (11, 105, 'profile'), (12, 105, 'applied');
    """)


def _seed_clinical_db(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE trial_enrollments (
            id INTEGER PRIMARY KEY,
            site_name TEXT NOT NULL,
            completed INTEGER NOT NULL
        );
        INSERT INTO trial_enrollments (id, site_name, completed) VALUES
            (1, 'Mayo Clinic Rochester', 1),
            (2, 'Mayo Clinic Rochester', 1),
            (3, 'Mayo Clinic Rochester', 1),
            (4, 'Mayo Clinic Rochester', 0),
            (5, 'Boston General', 1),
            (6, 'Boston General', 1),
            (7, 'Boston General', 0),
            (8, 'Boston General', 0),
            (9, 'UCSF Medical Center', 1),
            (10, 'UCSF Medical Center', 1);
    """)


SQL_CHALLENGES = {
    "sql-compensation": {
        "seed": _seed_compensation_db,
        "reference": (
            "SELECT d.department_name, COUNT(e.id) AS total_headcount, "
            "ROUND(AVG(e.salary), 2) AS avg_salary "
            "FROM departments d "
            "JOIN employees e ON d.id = e.department_id "
            "GROUP BY d.department_name "
            "ORDER BY avg_salary DESC"
        ),
    },
    "sql-retention": {
        "seed": _seed_retention_db,
        "reference": (
            "SELECT school, COUNT(*) AS total_interns, "
            "ROUND(100.0 * SUM(CASE WHEN received_offer THEN 1 ELSE 0 END) / COUNT(*), 1) AS return_rate_pct "
            "FROM interns "
            "WHERE cohort = 'Summer 2026' "
            "GROUP BY school "
            "HAVING COUNT(*) >= 2 "
            "ORDER BY return_rate_pct DESC"
        ),
    },
    "sql-funnel": {
        "seed": _seed_funnel_db,
        "reference": (
            "SELECT stage, COUNT(DISTINCT user_id) AS users "
            "FROM funnel_events "
            "GROUP BY stage "
            "ORDER BY users DESC"
        ),
    },
    "sql-clinical": {
        "seed": _seed_clinical_db,
        "reference": (
            "SELECT site_name, COUNT(*) AS total_patients, "
            "ROUND(100.0 * SUM(completed) / COUNT(*), 1) AS completion_pct "
            "FROM trial_enrollments "
            "GROUP BY site_name "
            "ORDER BY completion_pct DESC, site_name ASC"
        ),
    },
}


def _normalize_cell(val: Any) -> str:
    if val is None:
        return "NULL"
    if isinstance(val, float):
        return f"{val:.2f}" if abs(val - round(val, 2)) < 1e-9 else str(val)
    return str(val)


def _strip_sql_comments(sql: str) -> str:
    lines = []
    for line in sql.splitlines():
        stripped = line.strip()
        if stripped.startswith("--"):
            continue
        lines.append(line)
    return "\n".join(lines).strip().rstrip(";").strip()


def run_sql_challenge(challenge_id: str, sql: str) -> dict:
    spec = SQL_CHALLENGES[challenge_id]
    cleaned = _strip_sql_comments(sql)
    if not cleaned:
        return {"ok": False, "passed": False, "error": "Please enter a SQL query.", "columns": [], "rows": []}
    if ";" in cleaned:
        return {"ok": False, "passed": False, "error": "Only a single SELECT statement is allowed.", "columns": [], "rows": []}

    started = time.perf_counter()
    conn = sqlite3.connect(":memory:")
    try:
        spec["seed"](conn)
        ref_cur = conn.execute(spec["reference"])
        expected_cols = [d[0] for d in (ref_cur.description or [])]
        expected_rows = [[_normalize_cell(v) for v in row] for row in ref_cur.fetchall()]

        conn.execute("PRAGMA query_only = ON")
        conn.set_authorizer(_sql_authorizer)

        cur = conn.execute(cleaned)
        cols = [d[0] for d in (cur.description or [])]
        raw_rows = cur.fetchmany(100)
        rows = [[_normalize_cell(v) for v in row] for row in raw_rows]
    except sqlite3.Error as exc:
        return {"ok": False, "passed": False, "error": f"SQL error: {exc}", "columns": [], "rows": []}
    finally:
        conn.close()

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    passed = (cols == expected_cols) and (rows == expected_rows)
    if not passed and len(rows) == len(expected_rows) and len(cols) == len(expected_cols):
        # Allow minor float formatting differences (e.g., 100.0 vs 100.00)
        def _canon(r: list[str]) -> list[str]:
            out = []
            for cell in r:
                try:
                    out.append(f"{float(cell):.2f}")
                except ValueError:
                    out.append(cell)
            return out
        passed = [_canon(r) for r in rows] == [_canon(r) for r in expected_rows]

    message = (
        f"All {len(expected_rows)} expected rows matched in {elapsed_ms} ms."
        if passed
        else f"Query executed in {elapsed_ms} ms, but output differs from expected ({len(rows)} rows vs {len(expected_rows)} expected)."
    )
    return {
        "ok": True,
        "passed": passed,
        "elapsed_ms": elapsed_ms,
        "columns": cols,
        "rows": rows,
        "message": message,
    }


def _validate_python_ast(code: str) -> str | None:
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return f"Syntax error on line {exc.lineno}: {exc.msg}"

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root not in ALLOWED_PYTHON_IMPORTS:
                    return f"Import of '{root}' is not allowed in the sandbox."
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root not in ALLOWED_PYTHON_IMPORTS:
                return f"Import from '{root}' is not allowed in the sandbox."
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in FORBIDDEN_PYTHON_CALLS:
                return f"Call to '{node.func.id}()' is not allowed in the sandbox."
        elif isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            return "Access to dunder attributes is not allowed in the sandbox."
    return None


def run_ratelimiter_challenge(code: str) -> dict:
    ast_err = _validate_python_ast(code)
    if ast_err:
        return {"ok": False, "passed": False, "error": ast_err, "columns": [], "rows": []}

    harness = (
        "import json\n"
        + code
        + "\n\n"
        + """
def _run_tests():
    if 'is_request_allowed' not in globals():
        print(json.dumps({"ok": False, "passed": False, "error": "Function is_request_allowed(...) is not defined.", "columns": [], "rows": []}))
        return
    cases = []
    # Test 1: 5 rapid calls at t=0s should all succeed
    burst = [bool(is_request_allowed('u1', 0.0, 5, 60.0)) for _ in range(5)]
    c1 = all(burst)
    cases.append(["Test 1: Initial Burst", "5 calls at t=0s (limit 5/60s)", "All True", "All True" if c1 else str(burst), "PASS" if c1 else "FAIL"])

    # Test 2: 6th call at t=5s should be throttled
    r2 = bool(is_request_allowed('u1', 5.0, 5, 60.0))
    c2 = (r2 is False)
    cases.append(["Test 2: Exceeded Rate", "6th call at t=5s", "False", str(r2), "PASS" if c2 else "FAIL"])

    # Test 3: Call at t=65s after window expiry should succeed
    r3 = bool(is_request_allowed('u1', 65.0, 5, 60.0))
    c3 = (r3 is True)
    cases.append(["Test 3: Window Expiry", "Call at t=65s", "True", str(r3), "PASS" if c3 else "FAIL"])

    # Test 4: Separate user u2 should have independent quota
    r4 = bool(is_request_allowed('u2', 5.0, 5, 60.0))
    c4 = (r4 is True)
    cases.append(["Test 4: User Isolation", "u2 call at t=5s", "True", str(r4), "PASS" if c4 else "FAIL"])

    passed = c1 and c2 and c3 and c4
    print(json.dumps({
        "ok": True,
        "passed": passed,
        "columns": ["Test Case", "Input", "Expected", "Actual", "Status"],
        "rows": cases,
        "message": "All 4 test cases passed." if passed else "One or more test cases failed."
    }))

_run_tests()
"""
    )

    started = time.perf_counter()
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", harness],
            capture_output=True,
            text=True,
            timeout=2.5,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "passed": False, "error": "Execution timed out (2.5s limit).", "columns": [], "rows": []}

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    if proc.returncode != 0:
        err = (proc.stderr or "Execution failed.").strip().splitlines()[-1]
        return {"ok": False, "passed": False, "error": err, "columns": [], "rows": []}

    try:
        result = json.loads(proc.stdout.strip().splitlines()[-1])
        result["elapsed_ms"] = elapsed_ms
        return result
    except Exception:
        return {"ok": False, "passed": False, "error": "Could not parse test runner output.", "columns": [], "rows": []}


def run_dedup_challenge(code: str) -> dict:
    ast_err = _validate_python_ast(code)
    if ast_err:
        return {"ok": False, "passed": False, "error": ast_err, "columns": [], "rows": []}

    harness = (
        "import json\n"
        + code
        + "\n\n"
        + """
def _run_tests():
    if 'deduplicate_events' not in globals():
        print(json.dumps({"ok": False, "passed": False, "error": "Function deduplicate_events(events) is not defined.", "columns": [], "rows": []}))
        return
    sample = [
        {"event_id": "e1", "type": "click"},
        {"event_id": "", "type": "noise"},
        {"event_id": "e2", "type": "view"},
        {"event_id": "e1", "type": "click_dup"},
        {"type": "missing_id"},
        {"event_id": "e3", "type": "apply"},
    ]
    out = deduplicate_events(sample)
    ids = [e.get("event_id") for e in out] if isinstance(out, list) else []
    c1 = ids == ["e1", "e2", "e3"]
    c2 = bool(out) and out[0].get("type") == "click"
    c3 = deduplicate_events([]) == []
    cases = [
        ["Test 1: Order & Dedup", "6 raw events", "['e1', 'e2', 'e3']", str(ids), "PASS" if c1 else "FAIL"],
        ["Test 2: Keep First Seen", "Duplicate e1", "type='click'", str(out[0].get("type") if out else None), "PASS" if c2 else "FAIL"],
        ["Test 3: Empty Input", "[]", "[]", str(deduplicate_events([])), "PASS" if c3 else "FAIL"],
    ]
    passed = c1 and c2 and c3
    print(json.dumps({
        "ok": True,
        "passed": passed,
        "columns": ["Test Case", "Input", "Expected", "Actual", "Status"],
        "rows": cases,
        "message": "All 3 test cases passed." if passed else "One or more test cases failed."
    }))

_run_tests()
"""
    )

    started = time.perf_counter()
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", harness],
            capture_output=True,
            text=True,
            timeout=2.5,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "passed": False, "error": "Execution timed out (2.5s limit).", "columns": [], "rows": []}

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    if proc.returncode != 0:
        err = (proc.stderr or "Execution failed.").strip().splitlines()[-1]
        return {"ok": False, "passed": False, "error": err, "columns": [], "rows": []}

    try:
        result = json.loads(proc.stdout.strip().splitlines()[-1])
        result["elapsed_ms"] = elapsed_ms
        return result
    except Exception:
        return {"ok": False, "passed": False, "error": "Could not parse test runner output.", "columns": [], "rows": []}


def run_sharpe_challenge(code: str) -> dict:
    ast_err = _validate_python_ast(code)
    if ast_err:
        return {"ok": False, "passed": False, "error": ast_err, "columns": [], "rows": []}

    harness = (
        "import json\n"
        + code
        + "\n\n"
        + """
def _run_tests():
    if 'sharpe_ratio' not in globals():
        print(json.dumps({"ok": False, "passed": False, "error": "Function sharpe_ratio(returns, risk_free=0.0) is not defined.", "columns": [], "rows": []}))
        return
    r1 = round(float(sharpe_ratio([0.02, 0.04, 0.06], 0.01)), 2)
    c1 = abs(r1 - 1.84) <= 0.02
    r2 = round(float(sharpe_ratio([0.05, 0.05, 0.05], 0.01)), 2)
    c2 = r2 == 0.0
    r3 = round(float(sharpe_ratio([], 0.01)), 2)
    c3 = r3 == 0.0
    cases = [
        ["Test 1: Positive Excess", "[0.02, 0.04, 0.06], rf=0.01", "1.84", str(r1), "PASS" if c1 else "FAIL"],
        ["Test 2: Zero Volatility", "[0.05, 0.05, 0.05], rf=0.01", "0.0", str(r2), "PASS" if c2 else "FAIL"],
        ["Test 3: Empty Returns", "[], rf=0.01", "0.0", str(r3), "PASS" if c3 else "FAIL"],
    ]
    passed = c1 and c2 and c3
    print(json.dumps({
        "ok": True,
        "passed": passed,
        "columns": ["Test Case", "Input", "Expected", "Actual", "Status"],
        "rows": cases,
        "message": "All 3 test cases passed." if passed else "One or more test cases failed."
    }))

_run_tests()
"""
    )

    started = time.perf_counter()
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", harness],
            capture_output=True,
            text=True,
            timeout=2.5,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "passed": False, "error": "Execution timed out (2.5s limit).", "columns": [], "rows": []}

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    if proc.returncode != 0:
        err = (proc.stderr or "Execution failed.").strip().splitlines()[-1]
        return {"ok": False, "passed": False, "error": err, "columns": [], "rows": []}

    try:
        result = json.loads(proc.stdout.strip().splitlines()[-1])
        result["elapsed_ms"] = elapsed_ms
        return result
    except Exception:
        return {"ok": False, "passed": False, "error": "Could not parse test runner output.", "columns": [], "rows": []}


@router.post("/run")
async def run_sandbox(data: SandboxRunRequest, request: Request):
    from hives.careers.accounts import same_origin
    same_origin(request)
    cid = data.challenge_id.strip()
    if cid in SQL_CHALLENGES:
        result = run_sql_challenge(cid, data.code)
    elif cid == "algo-ratelimiter":
        result = run_ratelimiter_challenge(data.code)
    elif cid == "algo-dedup":
        result = run_dedup_challenge(data.code)
    elif cid == "algo-sharpe":
        result = run_sharpe_challenge(data.code)
    else:
        raise HTTPException(404, "Unknown sandbox challenge.")

    try:
        from hives.careers.accounts import PracticeHistoryEntry, record_practice_history
        await record_practice_history(
            request,
            PracticeHistoryEntry(
                kind="sandbox",
                job_id=cid,
                title=cid,
                company="workBee Sandbox",
                score=100 if result.get("passed") else 0,
                summary={"passed": bool(result.get("passed"))},
            ),
        )
    except Exception:
        pass
    return result
