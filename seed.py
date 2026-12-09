"""Наполнение БД демонстрационными данными (seed data).

Запуск:  python seed.py          — создать таблицы и наполнить пустую БД
         python seed.py --reset  — удалить файл БД и создать заново
Данные вымышленные. Генератор детерминирован (random.seed(14)), поэтому результат повторяем.
Журнал заполняется неделя за неделей (сентябрь–декабрь 2026), после каждой недели
выполняется пересчёт риска — так появляются история индекса и даты срабатывания правил.
"""
from __future__ import annotations

import random
import sys
from datetime import date, datetime, timedelta

from sqlmodel import Session, select

from app.database.models import (Attendance, Curator, Grade, Lesson, LessonKind, Student, StudyGroup,
                                 Subject)
from app.services import risk

CURATORS = [
    ("Ахметова Гульнара Сериковна", "g.akhmetova@aiu.example", "+7 701 111 2233"),
    ("Петров Игорь Викторович", "i.petrov@aiu.example", "+7 702 222 3344"),
    ("Сейтқали Әсел Нұрланқызы", "a.seitkali@aiu.example", "+7 705 333 4455"),
]
GROUPS = [("ИС-24А", 2, 0), ("ИС-24Б", 2, 1), ("ВТ-25", 1, 2)]
SUBJECTS = [("Базы данных", 5), ("Математический анализ", 5), ("Программирование на Python", 6),
            ("Английский язык", 3), ("Компьютерные сети", 4)]
NAMES = [
    "Абдрахманов Ерлан", "Бекова Айгерим", "Васильев Дмитрий", "Ганиева Камила", "Жумабаев Арман",
    "Ким Виктория", "Нурланов Данияр", "Оспанова Мадина", "Сергеев Никита", "Тулегенова Алия",
    "Ахметов Данияр", "Беляева Анна", "Есенова Дана", "Иманбеков Нурсултан", "Козлова Мария",
    "Мухамеджанов Тимур", "Орлова Елена", "Рахимова Жанар", "Смирнов Павел", "Утепов Бауыржан",
    "Айтбаева Томирис", "Байжанов Ильяс", "Гребенщиков Артём", "Дәулетова Аружан", "Ержанов Алихан",
    "Захарова Полина", "Исаев Руслан", "Кенжебаева Саule", "Лукпанов Алмас", "Нұрғали Інжу",
]
# профили: (вероятность пропуска, распределение оценок, особенность)
PROFILES = {
    "excellent": (0.03, [5, 5, 5, 4]),
    "good": (0.08, [5, 4, 4, 4, 3]),
    "average": (0.15, [4, 3, 3, 4, 3, 2]),
    "absentee": (0.42, [4, 3, 3, 3]),
    "borderline": (0.26, [3, 3, 2, 3, 4]),
    "failing": (0.12, [3, 3, 4]),          # в конце — три двойки подряд
    "recovering": (0.38, [3, 4, 4]),       # много пропусков в начале, потом ходит
    "sick": (0.05, [4, 5, 4]),             # пропуски по уважительной причине
}
PLAN = ["excellent", "good", "average", "absentee", "good", "failing", "average", "excellent", "borderline", "good",
        "absentee", "failing", "good", "average", "sick", "excellent", "borderline", "good", "recovering", "average",
        "good", "excellent", "average", "failing", "good", "absentee", "average", "good", "borderline", "excellent"]

START = date(2026, 9, 1)
WEEKS = 14


def seed(session: Session, verbose: bool = False) -> dict:
    rnd = random.Random(14)  # nosec B311 — демо-данные, не криптография
    risk.ensure_settings(session)
    curators = [Curator(full_name=n, email=e, phone=p) for n, e, p in CURATORS]
    session.add_all(curators)
    session.flush()
    groups = [StudyGroup(name=n, course=c, curator_id=curators[i].id) for n, c, i in GROUPS]
    session.add_all(groups)
    subjects = [Subject(name=n, credits=c) for n, c in SUBJECTS]
    session.add_all(subjects)
    session.flush()

    students: list[tuple[Student, str]] = []
    for i, name in enumerate(NAMES):
        name = name.replace("Саule", "Сауле")
        grp = groups[i // 10]
        login = f"st{i + 1:02d}"
        st = Student(full_name=name, email=f"{login}@student.aiu.example", group_id=grp.id,
                     created_at=datetime(2026, 9, 1, 9, 0))
        session.add(st)
        students.append((st, PLAN[i]))
    session.flush()

    for week in range(WEEKS):
        monday = START + timedelta(days=7 * week - START.weekday())
        for grp in groups:
            members = [(s, p) for s, p in students if s.group_id == grp.id]
            for k, subj in enumerate(subjects):
                day = monday + timedelta(days=k % 5)
                if day < START:
                    continue
                kind = [LessonKind.lecture, LessonKind.practice, LessonKind.lab][(week + k) % 3]
                lesson = Lesson(group_id=grp.id, subject_id=subj.id, lesson_date=day, kind=kind)
                session.add(lesson)
                session.flush()
                for st, prof in members:
                    p_abs, _ = PROFILES[prof]
                    if prof == "recovering":
                        p_abs = 0.55 if week < 6 else 0.04
                    status = "absent" if rnd.random() < p_abs else ("late" if rnd.random() < 0.05 else "present")
                    if prof == "sick" and 5 <= week <= 7:
                        status = "excused"
                    session.add(Attendance(lesson_id=lesson.id, student_id=st.id, status=status))
                # оценка за практику/лабораторную — примерно у половины студентов
                if kind != LessonKind.lecture:
                    for st, prof in members:
                        if rnd.random() < 0.5:
                            _, dist = PROFILES[prof]
                            value = rnd.choice(dist)
                            if prof == "failing" and week >= WEEKS - 4:
                                value = 2
                            session.add(Grade(student_id=st.id, subject_id=subj.id, value=value,
                                              graded_at=datetime.combine(day, datetime.min.time()) + timedelta(hours=10 + k)))
        session.commit()
        calc_day = datetime.combine(monday + timedelta(days=5), datetime.min.time()) + timedelta(hours=6)
        res = risk.recalculate(session, now=calc_day)
        if verbose:
            print(f"неделя {week + 1:2d} ({calc_day:%d.%m}): {res['levels']}, новых оповещений: {res['new_alerts']}")

    # для части эпизодов тьютор уже принял меры
    from app.database.models import Alert, AlertStatus
    alerts = session.exec(select(Alert).order_by(Alert.triggered_at)).all()
    for a in alerts[: max(1, len(alerts) // 3)]:
        a.status = AlertStatus.closed
        a.action_note = "Проведена беседа со студентом и родителями, составлен план отработок"
        session.add(a)
    for a in alerts[len(alerts) // 3: len(alerts) // 3 + 2]:
        a.status = AlertStatus.in_progress
        a.action_note = "Назначена встреча с куратором"
        session.add(a)
    session.commit()
    return {"students": len(students), "groups": len(groups), "subjects": len(subjects), "alerts": len(alerts)}


if __name__ == "__main__":
    from sqlmodel import SQLModel

    from app.database.db import engine, init_db

    init_db()
    if "--reset" in sys.argv:  # работает для любой БД из DATABASE_URL, а не только для data/database.db
        SQLModel.metadata.drop_all(engine)
        init_db()
    with Session(engine) as s:
        if s.exec(select(Student)).first():
            print("БД уже заполнена. Для пересоздания: python seed.py --reset")
        else:
            print(seed(s, verbose=True))
