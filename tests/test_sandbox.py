"""Tests for the workBee Technical & SQL Sandbox execution engine."""
import unittest
from fastapi.testclient import TestClient
from hives.careers.app import app


class SandboxTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_sql_compensation_passes_valid_query(self):
        sql = (
            "SELECT d.department_name, COUNT(e.id) AS total_headcount, "
            "ROUND(AVG(e.salary), 2) AS avg_salary "
            "FROM departments d JOIN employees e ON d.id = e.department_id "
            "GROUP BY d.department_name ORDER BY avg_salary DESC;"
        )
        res = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-compensation", "code": sql},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["ok"])
        self.assertTrue(body["passed"])
        self.assertEqual(body["columns"], ["department_name", "total_headcount", "avg_salary"])
        self.assertEqual(body["rows"][0][0], "Infrastructure Engineering")

    def test_sql_compensation_rejects_wrong_query_and_ddl(self):
        res_wrong = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-compensation", "code": "SELECT 1 AS x"},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_wrong.status_code, 200)
        self.assertFalse(res_wrong.json()["passed"])

        res_drop = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-compensation", "code": "DROP TABLE employees"},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_drop.status_code, 200)
        self.assertFalse(res_drop.json()["passed"])
        self.assertIn("SQL error", res_drop.json()["error"])

    def test_sql_retention_passes_valid_query(self):
        sql = (
            "SELECT school, COUNT(*) AS total_interns, "
            "ROUND(100.0 * SUM(CASE WHEN received_offer THEN 1 ELSE 0 END) / COUNT(*), 1) AS return_rate_pct "
            "FROM interns WHERE cohort = 'Summer 2026' "
            "GROUP BY school HAVING COUNT(*) >= 2 ORDER BY return_rate_pct DESC;"
        )
        res = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-retention", "code": sql},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["passed"])
        self.assertEqual(body["rows"][0][0], "University of South Florida")

    def test_algo_ratelimiter_passes_and_blocks_unsafe_imports(self):
        code = (
            "from collections import deque\n"
            "user_requests = {}\n"
            "def is_request_allowed(user_id: str, timestamp: float, max_requests: int = 5, window_seconds: float = 60.0) -> bool:\n"
            "    q = user_requests.setdefault(user_id, deque())\n"
            "    while q and timestamp - q[0] >= window_seconds:\n"
            "        q.popleft()\n"
            "    if len(q) < max_requests:\n"
            "        q.append(timestamp)\n"
            "        return True\n"
            "    return False\n"
        )
        res = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "algo-ratelimiter", "code": code},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["passed"])
        self.assertEqual(len(body["rows"]), 4)

        res_bad = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "algo-ratelimiter", "code": "import os\ndef is_request_allowed(*a): return True"},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_bad.status_code, 200)
        self.assertFalse(res_bad.json()["passed"])
        self.assertIn("not allowed", res_bad.json()["error"])

    def test_sql_funnel_and_algo_dedup(self):
        sql = "SELECT stage, COUNT(DISTINCT user_id) AS users FROM funnel_events GROUP BY stage ORDER BY users DESC;"
        res_sql = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-funnel", "code": sql},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_sql.status_code, 200)
        self.assertTrue(res_sql.json()["passed"])
        self.assertEqual(res_sql.json()["rows"][0], ["signup", "5"])

        py_code = (
            "def deduplicate_events(events):\n"
            "    seen = set()\n"
            "    out = []\n"
            "    for ev in events:\n"
            "        eid = ev.get('event_id')\n"
            "        if eid and eid not in seen:\n"
            "            seen.add(eid)\n"
            "            out.append(ev)\n"
            "    return out\n"
        )
        res_py = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "algo-dedup", "code": py_code},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_py.status_code, 200)
        self.assertTrue(res_py.json()["passed"])

    def test_healthcare_sql_and_finance_sharpe(self):
        sql = (
            "SELECT site_name, COUNT(*) AS total_patients, "
            "ROUND(100.0 * SUM(completed) / COUNT(*), 1) AS completion_pct "
            "FROM trial_enrollments GROUP BY site_name "
            "ORDER BY completion_pct DESC, site_name ASC;"
        )
        res_sql = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "sql-clinical", "code": sql},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_sql.status_code, 200)
        self.assertTrue(res_sql.json()["passed"])
        self.assertEqual(res_sql.json()["rows"][0][0], "UCSF Medical Center")

        py_code = (
            "import math\n"
            "def sharpe_ratio(returns, risk_free=0.0):\n"
            "    if not returns: return 0.0\n"
            "    m = sum(returns) / len(returns)\n"
            "    s = math.sqrt(sum((r - m) ** 2 for r in returns) / len(returns))\n"
            "    return 0.0 if s < 1e-12 else round((m - risk_free) / s, 2)\n"
        )
        res_py = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "algo-sharpe", "code": py_code},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res_py.status_code, 200)
        self.assertTrue(res_py.json()["passed"])

    def test_unknown_challenge_returns_404(self):
        res = self.client.post(
            "/api/careers/sandbox/run",
            json={"challenge_id": "nonexistent", "code": "SELECT 1"},
            headers={"origin": "http://testserver"},
        )
        self.assertEqual(res.status_code, 404)


if __name__ == "__main__":
    unittest.main()
