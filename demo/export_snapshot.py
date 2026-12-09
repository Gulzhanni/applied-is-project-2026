"""Снимает срез данных с настоящего API (демо-БД) для статической демо-версии на GitHub Pages.
Запуск: DATABASE_URL=sqlite:////tmp/demo.db python demo/export_snapshot.py"""
import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.main import app  # noqa: E402

OUT = Path(__file__).resolve().parent / "site" / "data.js"

with TestClient(app) as c:
    tok = c.post("/api/auth/login", json={"username": "admin", "password": "Admin2026!"}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    g = lambda p: c.get("/api" + p, headers=h).json()  # noqa: E731
    students = g("/students?sort=name&limit=1000")
    data = {
        "students": students,
        "cards": {s["id"]: g(f"/students/{s['id']}") for s in students},
        "dashboard": g("/risk/dashboard"),
        "alerts": g("/alerts?limit=1000"),
        "notifications": g("/notifications?limit=1000"),
        "groups": g("/groups"), "curators": g("/curators"), "subjects": g("/subjects"),
        "settings": g("/settings"),
        "lessons": g("/lessons?limit=1000"),
        "grades": g("/grades?limit=1000"),
        "users": g("/users"),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("window.DEMO_DATA = " + json.dumps(data, ensure_ascii=False, default=str) + ";\n")
    print(OUT, OUT.stat().st_size, {k: len(v) for k, v in data.items() if isinstance(v, list)})
