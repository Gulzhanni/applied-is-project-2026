"""ЛР №3–4, №7: CRUD через REST API, фильтрация, валидация (TestClient, без запуска uvicorn)."""


def gid(client, h):
    return client.get("/api/groups", headers=h).json()[0]["id"]


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok", "service": "ews-tutor"}


def test_get_students_200_list(client, admin):
    r = client.get("/api/students", headers=admin)
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list) and len(data) == 30
    assert {"id", "full_name", "risk_index", "risk_level"} <= data[0].keys()


def test_post_student_201(client, tutor):
    r = client.post("/api/students", headers=tutor,
                    json={"full_name": "Тестов Тест", "email": "test@student.aiu.example", "group_id": gid(client, tutor)})
    assert r.status_code == 201
    assert r.json()["full_name"] == "Тестов Тест" and r.json()["id"] > 0


def test_post_student_invalid_422(client, tutor):
    r = client.post("/api/students", headers=tutor, json={"full_name": "", "email": "not-an-email", "group_id": -1})
    assert r.status_code == 422
    fields = {e["loc"][-1] for e in r.json()["detail"]}
    assert {"full_name", "email", "group_id"} <= fields


def test_duplicate_email_409(client, tutor):
    body = {"full_name": "Двойник Тест", "email": "st01@student.aiu.example", "group_id": gid(client, tutor)}
    assert client.post("/api/students", headers=tutor, json=body).status_code == 409


def test_get_student_by_id_and_404(client, admin):
    assert client.get("/api/students/1", headers=admin).json()["student"]["id"] == 1
    r = client.get("/api/students/99999", headers=admin)
    assert r.status_code == 404 and "не найден" in r.json()["detail"]


def test_patch_changes_only_sent_field(client, tutor):
    before = client.get("/api/students/1", headers=tutor).json()["student"]
    r = client.patch("/api/students/1", headers=tutor, json={"full_name": "Новое Имя"})
    assert r.status_code == 200
    assert r.json()["full_name"] == "Новое Имя" and r.json()["email"] == before["email"]


def test_put_replaces_student(client, tutor):
    r = client.put("/api/students/3", headers=tutor,
                   json={"full_name": "Заменённый Студент", "email": "new3@student.aiu.example", "group_id": 2})
    assert r.status_code == 200 and r.json()["group_id"] == 2


def test_delete_then_patch_404(client, admin):
    assert client.delete("/api/students/2", headers=admin).status_code == 204
    assert client.patch("/api/students/2", headers=admin, json={"full_name": "Кто-то"}).status_code == 404
    assert client.delete("/api/students/2", headers=admin).status_code == 404


def test_search_and_filters(client, admin):
    rows = client.get("/api/students", headers=admin, params={"search": "Беляева"}).json()
    assert len(rows) == 1 and rows[0]["full_name"].startswith("Беляева")
    crit = client.get("/api/students", headers=admin, params={"risk_level": "critical"}).json()
    assert crit and all(r["risk_level"] == "critical" for r in crit)
    g = client.get("/api/students", headers=admin, params={"group_id": 1}).json()
    assert len(g) == 10 and {r["group_id"] for r in g} == {1}
    hi = client.get("/api/students", headers=admin, params={"min_risk": 60}).json()
    assert all(r["risk_index"] >= 60 for r in hi)


def test_filter_bounds_validation(client, admin):
    assert client.get("/api/students", headers=admin, params={"min_risk": 101}).status_code == 422
    assert client.get("/api/students", headers=admin, params={"sort": "drop"}).status_code == 422


def test_csv_report(client, admin):
    r = client.get("/api/reports/risk.csv", headers=admin)
    assert r.status_code == 200 and "Индекс риска" in r.text and r.text.count("\n") == 31
