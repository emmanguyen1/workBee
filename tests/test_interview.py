import unittest
from fastapi.testclient import TestClient
from unittest.mock import patch


class TestInterview(unittest.TestCase):
    def setUp(self):
        from hives.careers.app import app
        self.client = TestClient(app)

    def _start(self, **kwargs):
        body = {
            'job_id': 'test-job-1',
            'job_title': 'Software Engineering Intern',
            'company': 'Acme Corp',
            'job_description': 'Build scalable APIs using Python and FastAPI.',
            'requirements': ['Python', 'FastAPI', 'REST APIs'],
            'career_field': 'engineering',
            **kwargs
        }
        with patch('hives.careers.bee.enabled', return_value=False):
            return self.client.post('/api/bee/interview/start', json=body)

    def test_interview_start_no_api_key(self):
        resp = self._start()
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn('session_id', data)
        self.assertIn('question', data)
        self.assertIn('total_questions', data)
        q = data['question']
        self.assertIn('index', q)
        self.assertIn('type', q)
        self.assertIn('text', q)
        self.assertIn('context', q)

    def test_interview_answer_missing_session(self):
        body = {
            'session_id': 'bad-id',
            'question_index': 0,
            'answer_text': 'Some answer text here.',
        }
        with patch('hives.careers.bee.enabled', return_value=False):
            resp = self.client.post('/api/bee/interview/answer', json=body)
        self.assertEqual(resp.status_code, 404)

    def test_interview_full_flow(self):
        # Start a session
        start_resp = self._start()
        self.assertEqual(start_resp.status_code, 200)
        start_data = start_resp.json()
        session_id = start_data['session_id']
        total = start_data['total_questions']

        answer_body_base = {
            'session_id': session_id,
            'answer_text': 'In my previous project, I identified the problem, assigned tasks, executed the plan, and achieved a 20% improvement in performance.',
        }

        completed = False
        for idx in range(total):
            body = {**answer_body_base, 'question_index': idx}
            with patch('hives.careers.bee.enabled', return_value=False):
                resp = self.client.post('/api/bee/interview/answer', json=body)
            self.assertEqual(resp.status_code, 200)
            data = resp.json()

            # Check feedback keys on each answer
            feedback = data.get('feedback', {})
            self.assertIn('strengths', feedback)
            self.assertIn('improvements', feedback)
            self.assertIn('star_example', feedback)
            self.assertIn('score', feedback)

            if data.get('completed'):
                completed = True
                self.assertIsNone(data.get('next_question'))
                break

        self.assertTrue(completed, 'Interview should be completed after answering all questions')

    def test_practice_page_route(self):
        resp = self.client.get('/practice')
        self.assertEqual(resp.status_code, 200)
        self.assertIn('text/html', resp.headers.get('content-type', ''))
        self.assertIn('Practice with Bee', resp.text)
        self.assertIn('practice-customizer-form', resp.text)
        self.assertIn('industry-pills', resp.text)

    def test_distinct_pages_routes(self):
        # Sandbox route
        resp_sand = self.client.get('/sandbox')
        self.assertEqual(resp_sand.status_code, 200)
        self.assertIn('page-sandbox-editor', resp_sand.text)
        self.assertIn('page-sandbox-run', resp_sand.text)

        # Prep route
        resp_prep = self.client.get('/prep')
        self.assertEqual(resp_prep.status_code, 200)
        self.assertIn('prep-builder-form', resp_prep.text)
        self.assertIn('prep-generate-btn', resp_prep.text)

        # Behavioral route
        resp_behav = self.client.get('/behavioral')
        self.assertEqual(resp_behav.status_code, 200)
        self.assertIn('behavioral-competency-pills', resp_behav.text)
        self.assertIn('behavioral-questions-grid', resp_behav.text)

    def test_interview_industry_customization(self):
        from hives.careers.bee import local_interview_questions
        
        # Test Data & AI customization
        q_data = local_interview_questions('Machine Learning Intern', 'Databricks', 'data', ['PyTorch', 'SQL'])
        self.assertEqual(len(q_data), 3)
        self.assertIn('data anomaly, model bias, or pipeline failure', q_data[0]['text'])
        self.assertIn('data science or machine learning workflow', q_data[1]['text'])
        self.assertIn('data and AI strategy', q_data[2]['text'])

        # Test Software & Tech customization
        q_soft = local_interview_questions('Backend Engineer Intern', 'Stripe', 'software', ['Python', 'Postgres'])
        self.assertEqual(len(q_soft), 3)
        self.assertIn('production bug, architecture bottleneck, or engineering disagreement', q_soft[0]['text'])
        self.assertIn('design or debug a system', q_soft[1]['text'])
        self.assertIn('engineering standards at Stripe', q_soft[2]['text'])

        # Test Healthcare customization
        q_health = local_interview_questions('Clinical Research Associate', 'Pfizer', 'healthcare', ['GCP', 'Protocols'])
        self.assertEqual(len(q_health), 3)
        self.assertIn('protocol ambiguity, compliance deviation', q_health[0]['text'])
        self.assertIn('patient care, clinical data, or protocol compliance', q_health[1]['text'])
        self.assertIn('healthcare mission', q_health[2]['text'])

        # Test Product & UX customization
        q_prod = local_interview_questions('Product Designer', 'Figma', 'product', ['Figma', 'UX'])
        self.assertEqual(len(q_prod), 3)
        self.assertIn('user research or customer feedback strongly contradicted', q_prod[0]['text'])
        self.assertIn('user experience and make product trade-offs', q_prod[1]['text'])
        self.assertIn('product portfolio', q_prod[2]['text'])

        # Test Hardware & Aerospace customization
        q_aero = local_interview_questions('Robotics Engineer', 'SpaceX', 'hardware', ['ROS', 'C++'])
        self.assertEqual(len(q_aero), 3)
        self.assertIn('hardware, robotics, or test-stand project', q_aero[0]['text'])
        self.assertIn('hardware or robotics project involving', q_aero[1]['text'])
        self.assertIn('extreme operating conditions', q_aero[2]['text'])

        # Test Finance customization
        q_fin = local_interview_questions('Quant Analyst', 'Citadel', 'finance', ['Python', 'Stochastic'])
        self.assertEqual(len(q_fin), 3)
        self.assertIn('high-stakes financial analysis', q_fin[0]['text'])
        self.assertIn('quantitative analysis, financial model, or ledger system', q_fin[1]['text'])
        self.assertIn('FinTech landscape', q_fin[2]['text'])

        # Test Business & Consulting customization
        q_biz = local_interview_questions('Strategy Associate', 'McKinsey', 'business', ['Excel', 'Market Sizing'])
        self.assertEqual(len(q_biz), 3)
        self.assertIn('ambiguous business or operational bottleneck', q_biz[0]['text'])
        self.assertIn('strategic business or operational challenge', q_biz[1]['text'])
        self.assertIn('strategic growth and operational delivery', q_biz[2]['text'])

        # Test Nonprofit & Policy customization
        q_policy = local_interview_questions('Policy Analyst Intern', 'ACLU', 'policy', ['Research', 'Advocacy'])
        self.assertEqual(len(q_policy), 3)
        self.assertIn('community partners, students, or advocacy groups', q_policy[0]['text'])
        self.assertIn('program, curriculum, or policy initiative', q_policy[1]['text'])
        self.assertIn('public mission and community values', q_policy[2]['text'])

    def test_interview_start_with_initial_question_and_competency(self):
        scenario_prompt = 'Tell me about a time you had a fundamental disagreement with a colleague or manager.'
        resp = self._start(
            initial_question=scenario_prompt,
            competency='conflict',
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn('question', data)
        q = data['question']
        self.assertEqual(q['index'], 0)
        self.assertEqual(q['type'], 'behavioral')
        self.assertEqual(q['text'], scenario_prompt)
        self.assertIn('STAR Competency: Conflict', q['context'])

    def test_practice_page_has_scenario_banner(self):
        resp = self.client.get('/practice')
        self.assertEqual(resp.status_code, 200)
        self.assertIn('id="practice-scenario-banner"', resp.text)
        self.assertIn('id="scenario-banner-text"', resp.text)
        self.assertIn('id="scenario-clear-btn"', resp.text)

    def test_behavioral_page_has_deep_link_scenarios(self):
        resp = self.client.get('/behavioral')
        self.assertEqual(resp.status_code, 200)
        self.assertIn('href="/practice?competency=conflict&prompt=', resp.text)
        self.assertIn('data-competency="tradeoffs"', resp.text)
        self.assertIn('data-competency="impact"', resp.text)

    def test_interview_session_loads_from_postgres_when_memory_cache_empty(self):
        import json
        from unittest.mock import AsyncMock, patch
        from hives.careers import bee

        bee._INTERVIEW_SESSIONS.clear()
        stored_state = {
            'job': {'id': 'j1', 'title': 'SWE Intern', 'company': 'Stripe', 'career_field': 'software'},
            'questions': [
                {'type': 'behavioral', 'text': 'Q1', 'context': 'C1'},
                {'type': 'technical', 'text': 'Q2', 'context': 'C2'},
                {'type': 'motivational', 'text': 'Q3', 'context': 'C3'},
            ],
            'scores': [],
        }
        mock_conn = AsyncMock()
        mock_conn.fetchrow = AsyncMock(return_value={'state': json.dumps(stored_state)})
        mock_conn.execute = AsyncMock()
        mock_conn.close = AsyncMock()

        with patch('core.db.connect', AsyncMock(return_value=mock_conn)), patch('hives.careers.bee.enabled', return_value=False):
            resp = self.client.post(
                '/api/bee/interview/answer',
                json={'session_id': 'serverless-sid-1', 'question_index': 0, 'answer_text': 'I led a database migration that reduced latency by 35% across three services.'},
                headers={'origin': 'http://testserver'},
            )
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertIn('feedback', body)
            self.assertFalse(body['completed'])
            self.assertEqual(body['next_question']['text'], 'Q2')


if __name__ == '__main__':
    unittest.main()
