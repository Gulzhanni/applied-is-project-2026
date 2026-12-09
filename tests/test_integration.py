"""Интеграционные тесты (ЛР №8): API ↔ бизнес-логика ↔ БД ↔ уведомления."""
from datetime import date

from sqlmodel import Session, select

from app.database.models import Alert, Attendance, Lesson, Notification, Student


def new_student(client, h, email, group_id=1):
    r = client.post("/api/students", headers=h, json={"full_name": "Интеграционный Тест", "email": email, "group_id": group_id})
    assert r.status_code == 201
    return r.json()["id"]


def test_i1_grades_to_alert_to_two_notifications(client, tutor, engine):
    """Оценки (API) → пересчёт (сервис) → alert (БД) → письма куратору и студенту."""
    sid = new_student(client, tutor, "i1@student.aiu.example")
    for _ in range(3):
        r = client.post("/api/grades", headers=tutor, json={"student_id": sid, "subject_id": 1, "value": 2})
    assert r.json()["recalc"]["new_alerts"] == 1
    with Session(engine) as s:
        alert = s.exec(select(Alert).where(Alert.student_id == sid)).one()
        notes = s.exec(select(Notification).where(Notification.alert_id == alert.id)).all()
    assert alert.rule_code.value == "FAIL_STREAK_3"
    assert {n.recipient_role for n in notes} == {"curator", "student"}
    assert all(n.status.value == "sent" for n in notes)


def test_i2_no_duplicate_notifications_while_episode_open(client, tutor, engine):
    sid = new_student(client, tutor, "i2@student.aiu.example")
    for _ in range(5):
        client.post("/api/grades", headers=tutor, json={"student_id": sid, "subject_id": 1, "value": 2})
    with Session(engine) as s:
        assert len(s.exec(select(Alert).where(Alert.student_id == sid)).all()) == 1


def test_i3_lessons_attendance_absence_rule(client, tutor, engine):
    """Журнал посещаемости (API) → отметки в БД → правило П1 (> 30%)."""
    sid = new_student(client, tutor, "i3@student.aiu.example")
    for day in range(1, 11):
        st = "absent" if day <= 4 else "present"
        r = client.post("/api/lessons", headers=tutor, json={"group_id": 1, "subject_id": 2, "lesson_date": f"2026-12-{day:02d}",
                                                             "marks": [{"student_id": sid, "status": st}]})
        assert r.status_code == 201
    card = client.get(f"/api/students/{sid}", headers=tutor).json()
    assert card["explain"]["absence_rate"] == 0.4
    assert [r["code"] for r in card["explain"]["rules"]] == ["ABSENCE_30"]


def test_i4_invalid_lesson_is_rolled_back(client, tutor, engine):
    """Транзакция: студент не из группы → 422, ни занятие, ни отметки не записаны."""
    with Session(engine) as s:
        lessons_before = len(s.exec(select(Lesson)).all())
        att_before = len(s.exec(select(Attendance)).all())
    r = client.post("/api/lessons", headers=tutor, json={"group_id": 1, "subject_id": 1, "lesson_date": "2026-12-20",
                                                         "marks": [{"student_id": 25, "status": "absent"}]})  # студент из группы 3
    assert r.status_code == 422
    with Session(engine) as s:
        assert len(s.exec(select(Lesson)).all()) == lessons_before
        assert len(s.exec(select(Attendance)).all()) == att_before


def test_i5_crud_roundtrip_in_database(client, admin, engine):
    """Запись → чтение → изменение → удаление; каждый шаг проверяется прямым запросом к БД."""
    sid = new_student(client, admin, "i5@student.aiu.example")
    with Session(engine) as s:
        assert s.get(Student, sid).email == "i5@student.aiu.example"
    client.patch(f"/api/students/{sid}", headers=admin, json={"status": "academic_leave"})
    with Session(engine) as s:
        assert s.get(Student, sid).status.value == "academic_leave"
    client.delete(f"/api/students/{sid}", headers=admin)
    with Session(engine) as s:
        assert s.get(Student, sid) is None


def test_i6_delete_student_cascades(client, admin, engine):
    with Session(engine) as s:
        assert s.exec(select(Attendance).where(Attendance.student_id == 4)).first() is not None
    assert client.delete("/api/students/4", headers=admin).status_code == 204
    with Session(engine) as s:
        assert s.exec(select(Attendance).where(Attendance.student_id == 4)).first() is None
        assert s.exec(select(Alert).where(Alert.student_id == 4)).first() is None


def test_i7_settings_change_affects_rules(client, admin):
    """Настройки (БД) → бизнес-логика: порог П2 = 6 двоек снимает часть критических статусов."""
    before = len(client.get("/api/students", headers=admin, params={"risk_level": "critical"}).json())
    assert client.patch("/api/settings", headers=admin, json={"fail_streak_threshold": 6}).status_code == 200
    client.post("/api/risk/recalculate", headers=admin)
    after = len(client.get("/api/students", headers=admin, params={"risk_level": "critical"}).json())
    assert after < before


def test_i8_unique_open_episode_enforced_by_database(engine, client):
    """Частичный уникальный индекс ux_alert_open не даёт открыть второй эпизод того же правила."""
    import pytest
    from sqlalchemy.exc import IntegrityError

    from app.database.models import RuleCode
    with Session(engine) as s:
        open_alert = s.exec(select(Alert).where(Alert.cleared_at.is_(None))).first()
        s.add(Alert(student_id=open_alert.student_id, rule_code=RuleCode(open_alert.rule_code), details="дубль", risk_index=70))
        with pytest.raises(IntegrityError):
            s.commit()


def test_i9_alert_workflow(client, curator):
    alert = client.get("/api/alerts", headers=curator, params={"status": "new"}).json()[0]
    assert client.patch(f"/api/alerts/{alert['id']}", headers=curator, json={"status": "in_progress"}).status_code == 200
    assert client.patch(f"/api/alerts/{alert['id']}", headers=curator, json={"status": "closed"}).status_code == 422
    r = client.patch(f"/api/alerts/{alert['id']}", headers=curator, json={"status": "closed", "action_note": "Беседа проведена"})
    assert r.status_code == 200 and r.json()["status"] == "closed"
