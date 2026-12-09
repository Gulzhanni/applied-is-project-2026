"""Тесты безопасности (ЛР №8): аутентификация, роли, валидация, утечки информации."""
import logging


def test_s1_empty_password_rejected(client):
    r = client.post("/api/auth/login", json={"username": "admin", "password": ""})
    assert r.status_code == 422


def test_s2_wrong_password_401_generic_message(client):
    r1 = client.post("/api/auth/login", json={"username": "admin", "password": "wrong-pass1"})
    r2 = client.post("/api/auth/login", json={"username": "no_such_user", "password": "wrong-pass1"})
    assert r1.status_code == r2.status_code == 401
    assert r1.json() == r2.json() == {"detail": "Неверный логин или пароль"}  # не раскрываем, существует ли логин


def test_s3_no_token_401(client):
    for method, url in [("get", "/api/students"), ("get", "/api/notifications"), ("post", "/api/risk/recalculate")]:
        assert getattr(client, method)(url).status_code == 401


def test_s3b_forged_token_401(client):
    assert client.get("/api/students", headers={"Authorization": "Bearer forged-token"}).status_code == 401


def test_s4_malformed_json_400(client, tutor):
    r = client.post("/api/students", headers={**tutor, "Content-Type": "application/json"}, content='{"full_name": "Тест",')
    assert r.status_code == 400


def test_s5_curator_cannot_do_admin_actions(client, curator):
    assert client.patch("/api/settings", headers=curator, json={"absence_threshold": 0.5}).status_code == 403
    assert client.delete("/api/students/1", headers=curator).status_code == 403
    assert client.post("/api/users", headers=curator, json={"username": "hacker", "full_name": "Hacker",
                                                            "role": "admin", "password": "Qwerty123"}).status_code == 403
    assert client.post("/api/grades", headers=curator, json={"student_id": 1, "subject_id": 1, "value": 5}).status_code == 403


def test_s5b_tutor_cannot_change_settings(client, tutor):
    assert client.patch("/api/settings", headers=tutor, json={"absence_threshold": 0.5}).status_code == 403


def test_s6_weak_password_rejected_on_user_create(client, admin):
    for pwd in ["12345678", "short", "onlyletters", "newuser123"]:
        r = client.post("/api/users", headers=admin, json={"username": "newuser", "full_name": "Новый Пользователь",
                                                           "role": "curator", "password": pwd})
        assert r.status_code == 422, pwd
    r = client.post("/api/users", headers=admin, json={"username": "newuser", "full_name": "Новый Пользователь",
                                                       "role": "curator", "password": "Strong2026pass"})
    assert r.status_code == 201 and "password" not in r.text


def test_s7_password_never_logged(client, caplog):
    caplog.set_level(logging.INFO)
    client.post("/api/auth/login", json={"username": "admin", "password": "Wrong-Secret-777"})
    client.post("/api/auth/login", json={"username": "admin", "password": "Admin2026!"})
    assert "Wrong-Secret-777" not in caplog.text and "Admin2026!" not in caplog.text
    assert "login failed for user=admin" in caplog.text


def test_s8_bruteforce_lockout_429(client):
    for _ in range(5):
        client.post("/api/auth/login", json={"username": "tutor", "password": "bad-pass-1"})
    r = client.post("/api/auth/login", json={"username": "tutor", "password": "Tutor2026!"})
    assert r.status_code == 429


def test_s9_sql_injection_in_search_is_harmless(client, admin):
    r = client.get("/api/students", headers=admin, params={"search": "' OR 1=1; DROP TABLE student; --"})
    assert r.status_code == 200 and r.json() == []
    assert len(client.get("/api/students", headers=admin).json()) == 30


def test_s10_errors_do_not_leak_internals(client, admin):
    r = client.get("/api/students/abc", headers=admin)
    assert r.status_code == 422
    for secret in ["Traceback", "sqlite", "SELECT", "/home/", "password_hash"]:
        assert secret not in r.text
    users = client.get("/api/users", headers=admin).text
    assert "password_hash" not in users and "pbkdf2" not in users


def test_s11_logout_revokes_token(client, tutor):
    assert client.post("/api/auth/logout", headers=tutor).status_code == 204
    assert client.get("/api/students", headers=tutor).status_code == 401


def test_s12_security_headers(client):
    r = client.get("/api/health")
    assert r.headers["X-Content-Type-Options"] == "nosniff" and r.headers["X-Frame-Options"] == "DENY"


def test_s13_xss_payload_stored_as_text(client, tutor):
    r = client.post("/api/students", headers=tutor, json={"full_name": "<script>alert(1)</script>",
                                                          "email": "xss@student.aiu.example", "group_id": 1})
    assert r.status_code == 201  # хранится как текст; интерфейс экранирует вывод функцией esc()
