"""Нагрузочный тест (ЛР №8) — Locust.

Запуск (сервер уже работает на :8000):
  locust -f tests/load/locustfile.py --host http://127.0.0.1:8000 --headless -u 50 -r 5 -t 3m --csv docs/testing/load_50
Сценарий пользователя-тьютора: вход → дашборд, список и фильтры студентов, карточка, оповещения,
иногда выставление оценки (запись в БД + пересчёт риска).
"""
import random

from locust import HttpUser, between, task


class TutorUser(HttpUser):
    wait_time = between(1, 3)

    def on_start(self):
        r = self.client.post("/api/auth/login", json={"username": "tutor", "password": "Tutor2026!"}, name="POST /api/auth/login")
        self.client.headers["Authorization"] = f"Bearer {r.json()['access_token']}"

    @task(3)
    def dashboard(self):
        self.client.get("/api/risk/dashboard", name="GET /api/risk/dashboard")

    @task(4)
    def students(self):
        self.client.get("/api/students", name="GET /api/students")

    @task(2)
    def students_filtered(self):
        self.client.get("/api/students", params={"risk_level": random.choice(["critical", "medium", "low"]),  # nosec B311
                                                 "group_id": random.randint(1, 3)}, name="GET /api/students?filters")  # nosec B311

    @task(2)
    def student_card(self):
        self.client.get(f"/api/students/{random.randint(1, 30)}", name="GET /api/students/{id}")  # nosec B311

    @task(1)
    def alerts(self):
        self.client.get("/api/alerts", name="GET /api/alerts")

    @task(1)
    def add_grade(self):
        self.client.post("/api/grades", json={"student_id": random.randint(1, 30), "subject_id": random.randint(1, 5),  # nosec B311
                                              "value": random.choice([3, 4, 5])}, name="POST /api/grades")  # nosec B311
