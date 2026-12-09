"""ЛР8, задания 2, 3, 5: ручная проверка REST API через requests против запущенного сервера.
Запуск: uvicorn app.main:app  →  python tests/manual/api_check.py [http://localhost:8000]
Печатает для каждого сценария HTTP-статус и фрагмент ответа; результат сохраняется в docs/testing/api_check.json."""
import json
import sqlite3
import sys
from pathlib import Path

import requests

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000") + "/api"
DB = sys.argv[2] if len(sys.argv) > 2 else None  # путь к SQLite для проверки отката
rows = []


def call(no, title, method, path, expect, token=None, **kw):
    h = {"Authorization": f"Bearer {token}"} if token else {}
    if "data" in kw:
        h["Content-Type"] = "application/json"
    r = requests.request(method, BASE + path, headers=h, timeout=10, **kw)
    body = r.text[:110].replace("\n", " ")
    ok = r.status_code in expect
    rows.append({"no": no, "title": title, "request": f"{method} /api{path}", "expected": "/".join(map(str, expect)),
                 "status": r.status_code, "body": body, "ok": ok})
    print(f"{no:>3} {'OK ' if ok else 'BAD'} {r.status_code} {method:6} /api{path:<34} {body[:70]}")
    return r


def login(u, p):
    return requests.post(BASE + "/auth/login", json={"username": u, "password": p}, timeout=10).json()["access_token"]


tut, adm, cur = login("tutor", "Tutor2026!"), login("admin", "Admin2026!"), login("curator", "Curator2026!")
print("== Задание 2: REST API")
call("2.1", "GET — список студентов", "GET", "/students?limit=2", [200], tut)
new = call("2.2", "POST — новый студент", "POST", "/students", [201], tut,
           json={"full_name": "Проверочный Студент", "email": "check@student.aiu.example", "group_id": 1}).json()
call("2.3", "PUT — изменить студента", "PUT", f"/students/{new['id']}", [200], tut,
     json={"full_name": "Проверочный Студент", "email": "check@student.aiu.example", "group_id": 2, "status": "active"})
call("2.4", "DELETE — удалить студента", "DELETE", f"/students/{new['id']}", [204], adm)
call("2.5", "Ошибка: несуществующий id", "GET", "/students/99999", [404], tut)
call("2.6", "Пустые данные {}", "POST", "/students", [422, 400], tut, json={})
call("2.7", "Некорректный JSON", "POST", "/students", [400], tut, data='{"full_name": "А",')
call("2.8", "Без авторизации", "GET", "/students", [401])
call("2.9", "Оценка вне диапазона (7)", "POST", "/grades", [422], tut, json={"student_id": 1, "subject_id": 1, "value": 7})
print("== Задание 3: БД и откат транзакции")
con = sqlite3.connect(DB) if DB else None
before = con.execute("select count(*) from lesson").fetchone()[0] if con else None
before_att = con.execute("select count(*) from attendance").fetchone()[0] if con else None
r = call("3.1", "Занятие с чужим студентом → откат", "POST", "/lessons", [422], tut,
         json={"group_id": 1, "subject_id": 1, "lesson_date": "2026-12-10", "kind": "lecture",
               "marks": [{"student_id": 25, "status": "absent"}]})
if con:
    after, after_att = con.execute("select count(*) from lesson").fetchone()[0], con.execute("select count(*) from attendance").fetchone()[0]
    print(f"    lesson: {before} -> {after}, attendance: {before_att} -> {after_att}  (данные не изменились: {before == after and before_att == after_att})")
    rows.append({"no": "3.1b", "title": "Проверка БД после ошибки", "request": "SELECT count(*)", "expected": "без изменений",
                 "status": "—", "body": f"lesson {before}->{after}, attendance {before_att}->{after_att}", "ok": before == after and before_att == after_att})
call("3.2", "Обязательное поле пустое (ФИО='')", "POST", "/students", [422], tut, json={"full_name": "", "email": "x@y.kz", "group_id": 1})
print("== Задание 5: безопасность")
call("5.1", "Пустой пароль", "POST", "/auth/login", [422], json={"username": "admin", "password": ""})
call("5.2", "Неверный логин", "POST", "/auth/login", [401], json={"username": "nobody", "password": "Qwerty123"})
call("5.3", "Поддельный токен", "GET", "/risk/dashboard", [401], "forged-token")
call("5.4", "Неверный формат данных", "PATCH", "/settings", [400], adm, data="w_attendance=0.5")
call("5.5", "Куратор меняет настройки (действие админа)", "PATCH", "/settings", [403], cur, json={"absence_threshold": 0.5})
call("5.6", "Слабый пароль нового пользователя", "POST", "/users", [422], adm,
     json={"username": "weak", "full_name": "Weak User", "role": "tutor", "password": "12345678"})
Path("docs/testing").mkdir(parents=True, exist_ok=True)
Path("docs/testing/api_check.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1))
print(f"Итого: {sum(r['ok'] for r in rows)} из {len(rows)} проверок совпали с ожидаемым результатом")
