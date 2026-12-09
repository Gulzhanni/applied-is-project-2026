import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

PASSWORDS = {"admin": "Admin2026!", "tutor": "Tutor2026!", "curator": "Curator2026!"}


@pytest.fixture()
def engine(tmp_path, monkeypatch):
    """Отдельная временная БД SQLite на каждый тест — рабочая БД не затрагивается."""
    from sqlmodel import create_engine

    import app.database.db as db
    import app.main as main_mod
    eng = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    monkeypatch.setattr(db, "engine", eng)
    monkeypatch.setattr(main_mod, "engine", eng)
    return eng


@pytest.fixture()
def client(engine):
    from fastapi.testclient import TestClient
    from sqlmodel import Session

    import app.database.db as db
    from app import security
    from app.main import app

    def _session():
        with Session(engine) as s:
            yield s

    app.dependency_overrides[db.get_session] = _session
    security._fails.clear()
    with TestClient(app) as c:  # lifespan: таблицы + демо-данные + демо-пользователи
        yield c
    app.dependency_overrides.clear()


def login(client, user):
    r = client.post("/api/auth/login", json={"username": user, "password": PASSWORDS[user]})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture()
def admin(client):
    return login(client, "admin")


@pytest.fixture()
def tutor(client):
    return login(client, "tutor")


@pytest.fixture()
def curator(client):
    return login(client, "curator")
