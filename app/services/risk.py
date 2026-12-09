"""Бизнес-логика модуля раннего оповещения (Early Warning System).

Индекс риска R (0–100) = 100 * (w_att*K_att + w_ser*K_ser + w_avg*K_avg)
  K_att = min(A / порог_пропусков, 1)      A — доля пропусков без уважительной причины
  K_ser = min(S / порог_серии, 1)          S — текущая серия оценок «2» подряд
  K_avg = clamp((5 - M) / 3, 0, 1)         M — средний балл (шкала 2–5)
Правила:
  П1 ABSENCE_30    — A > 0,30 и проведено не меньше min_lessons занятий
  П2 FAIL_STREAK_3 — S >= 3
При срабатывании правила R поднимается минимум до level_high, уровень = critical,
куратору и студенту ставятся в очередь уведомления (один раз на эпизод).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Optional, Protocol

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, func, select

from app.database.models import (Alert, AlertStatus, Attendance, AttendanceStatus, Grade,
                                 Notification, NotificationStatus, RiskLevel, RiskSnapshot,
                                 RuleCode, Setting, Student, StudentStatus)

DEFAULT_SETTINGS: dict[str, tuple[float, str]] = {
    "absence_threshold": (0.30, "П1: доля пропусков, выше которой срабатывает правило"),
    "min_lessons": (6, "П1 включается после N проведённых занятий"),
    "fail_streak_threshold": (3, "П2: число оценок «2» подряд"),
    "count_excused": (0, "1 — считать уважительные пропуски пропусками"),
    "w_attendance": (0.45, "Вес посещаемости в индексе риска"),
    "w_streak": (0.30, "Вес серии двоек в индексе риска"),
    "w_average": (0.25, "Вес среднего балла в индексе риска"),
    "level_medium": (40, "Нижняя граница уровня «Средний»"),
    "level_high": (70, "Нижняя граница уровня «Высокий»"),
}

RULE_TITLES = {
    RuleCode.ABSENCE_30: "Пропущено более 30% занятий",
    RuleCode.FAIL_STREAK_3: "Три двойки подряд",
}
LEVEL_TITLES = {"low": "Низкий", "medium": "Средний", "high": "Высокий", "critical": "Критический"}


# ------------------------------------------------------------------ настройки
def ensure_settings(session: Session) -> None:
    for key, (value, desc) in DEFAULT_SETTINGS.items():
        if session.get(Setting, key) is None:
            session.add(Setting(key=key, value=value, description=desc))
    session.commit()


def load_settings(session: Session) -> dict[str, float]:
    ensure_settings(session)
    return {s.key: s.value for s in session.exec(select(Setting)).all()}


# ------------------------------------------------------------------ метрики и формула
@dataclass
class Metrics:
    lessons_held: int
    absences: int
    absence_rate: float
    avg_grade: Optional[float]
    fail_streak: int


@dataclass
class RiskResult:
    metrics: Metrics
    k_att: float
    k_ser: float
    k_avg: float
    base_index: int
    risk_index: int
    level: RiskLevel
    rules: dict[RuleCode, str]


def clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


def collect_metrics(session: Session, student_id: int, cfg: dict[str, float]) -> Metrics:
    statuses = session.exec(select(Attendance.status).where(Attendance.student_id == student_id)).all()
    if not cfg["count_excused"]:
        statuses = [s for s in statuses if s != AttendanceStatus.excused]
    missed_set = {AttendanceStatus.absent, AttendanceStatus.excused}
    held = len(statuses)
    missed = sum(1 for s in statuses if s in missed_set)
    grades = session.exec(select(Grade.value).where(Grade.student_id == student_id)
                          .order_by(Grade.graded_at, Grade.id)).all()
    avg = round(sum(grades) / len(grades), 2) if grades else None
    streak = 0
    for g in reversed(grades):  # серия двоек от самой свежей оценки назад
        if g != 2:
            break
        streak += 1
    return Metrics(held, missed, round(missed / held, 4) if held else 0.0, avg, streak)


def evaluate(m: Metrics, cfg: dict[str, float]) -> RiskResult:
    k_att = clamp(m.absence_rate / cfg["absence_threshold"])
    k_ser = clamp(m.fail_streak / cfg["fail_streak_threshold"])
    k_avg = clamp((5 - m.avg_grade) / 3) if m.avg_grade is not None else 0.0
    base = round(100 * (cfg["w_attendance"] * k_att + cfg["w_streak"] * k_ser + cfg["w_average"] * k_avg))
    base = int(clamp(base, 0, 100))

    rules: dict[RuleCode, str] = {}
    if m.lessons_held >= cfg["min_lessons"] and m.absence_rate >= cfg["absence_threshold"]:
        rules[RuleCode.ABSENCE_30] = (f"пропущено {m.absences} из {m.lessons_held} занятий "
                                      f"({m.absence_rate:.0%})")
    if m.fail_streak >= cfg["fail_streak_threshold"]:
        rules[RuleCode.FAIL_STREAK_3] = f"последние {m.fail_streak} оценки подряд — «2»"

    r = max(base, int(cfg["level_high"])) if rules else base
    if rules:
        level = RiskLevel.critical
    elif r >= cfg["level_high"]:
        level = RiskLevel.high
    elif r >= cfg["level_medium"]:
        level = RiskLevel.medium
    else:
        level = RiskLevel.low
    return RiskResult(m, round(k_att, 3), round(k_ser, 3), round(k_avg, 3), base, r, level, rules)


# ------------------------------------------------------------------ уведомления
class Sender(Protocol):
    def send(self, email: str, subject: str, body: str) -> None: ...


class LogSender:
    """Заглушка почтового шлюза: письма сохраняются в БД (таблица notification) и в журнал.
    В рабочей системе заменяется на SMTP или API мессенджера."""

    def __init__(self) -> None:
        self.outbox: list[tuple[str, str, str]] = []

    def send(self, email: str, subject: str, body: str) -> None:
        self.outbox.append((email, subject, body))


def compose(role: str, student: Student, rule: RuleCode, details: str, r: int) -> tuple[str, str]:
    group = student.group
    curator = group.curator if group else None
    subject = f"Раннее оповещение: {RULE_TITLES[rule].lower()} — {student.full_name}"
    if role == "curator":
        body = (f"Уважаемый(ая) {curator.full_name if curator else 'куратор'}!\n"
                f"У студента группы {group.name if group else ''} {student.full_name}: {details}.\n"
                f"Индекс риска отчисления: {r} из 100.\n"
                f"Рекомендуем провести беседу и отметить принятые меры в АРМ Тьютора.")
    else:
        body = (f"{student.full_name}, здравствуйте!\n"
                f"Система раннего оповещения зафиксировала: {details}.\n"
                f"Ваш индекс риска отчисления: {r} из 100.\n"
                f"Пожалуйста, свяжитесь с куратором "
                f"{curator.full_name if curator else ''} ({curator.email if curator else ''}), "
                f"чтобы составить план ликвидации задолженностей.")
    return subject, body


def _open_alert(session: Session, student: Student, rule: RuleCode, details: str, r: int,
                now: datetime) -> Optional[Alert]:
    exists = session.exec(select(Alert).where(Alert.student_id == student.id, Alert.rule_code == rule,
                                              Alert.cleared_at.is_(None))).first()
    if exists:
        return None
    alert = Alert(student_id=student.id, rule_code=rule, triggered_at=now, details=details, risk_index=r)
    session.add(alert)
    try:
        session.flush()
    except IntegrityError:  # гонка двух пересчётов: эпизод уже открыт
        session.rollback()
        return None
    curator = student.group.curator if student.group else None
    recipients = []
    if curator:
        recipients.append(("curator", curator.full_name, curator.email))
    recipients.append(("student", student.full_name, student.email))
    for role, name, email in recipients:
        subj, body = compose(role, student, rule, details, r)
        session.add(Notification(alert_id=alert.id, recipient_role=role, recipient_name=name,
                                 recipient_email=email, subject=subj, body=body, created_at=now))
    return alert


def dispatch(session: Session, sender: Sender, now: Optional[datetime] = None, max_attempts: int = 3) -> int:
    now = now or datetime.now()
    sent = 0
    for n in session.exec(select(Notification).where(Notification.status == NotificationStatus.queued)).all():
        n.attempts += 1
        try:
            sender.send(n.recipient_email, n.subject, n.body)
            n.status, n.sent_at = NotificationStatus.sent, now
            sent += 1
        except Exception:  # noqa: BLE001 — любая ошибка шлюза: повторим позже
            if n.attempts >= max_attempts:
                n.status = NotificationStatus.failed
        session.add(n)
    session.commit()
    return sent


# ------------------------------------------------------------------ основной расчёт
def recalculate(session: Session, sender: Optional[Sender] = None, now: Optional[datetime] = None,
                student_ids: Optional[list[int]] = None) -> dict:
    """Пакетный пересчёт индекса риска для активных студентов."""
    now = now or datetime.now()
    cfg = load_settings(session)
    query = select(Student).where(Student.status == StudentStatus.active)
    if student_ids:
        query = query.where(Student.id.in_(student_ids))
    students = session.exec(query).all()
    new_alerts: list[int] = []
    levels = {lvl.value: 0 for lvl in RiskLevel}
    for st in students:
        res = evaluate(collect_metrics(session, st.id, cfg), cfg)
        m = res.metrics
        session.add(RiskSnapshot(student_id=st.id, calc_at=now, lessons_held=m.lessons_held,
                                 absences=m.absences, absence_rate=m.absence_rate, avg_grade=m.avg_grade,
                                 fail_streak=m.fail_streak, risk_index=res.risk_index, risk_level=res.level))
        levels[res.level.value] += 1
        # закрываем эпизоды, условие которых больше не выполняется
        for alert in session.exec(select(Alert).where(Alert.student_id == st.id, Alert.cleared_at.is_(None))).all():
            if alert.rule_code not in res.rules:
                alert.cleared_at = now
                session.add(alert)
        session.flush()
        for rule, details in res.rules.items():
            alert = _open_alert(session, st, rule, details, res.risk_index, now)
            if alert:
                new_alerts.append(alert.id)
    session.commit()
    sent = dispatch(session, sender or LogSender(), now)
    return {"calculated_at": now.isoformat(timespec="seconds"), "students": len(students),
            "levels": levels, "new_alerts": len(new_alerts), "notifications_sent": sent}


def latest_snapshot(session: Session, student_id: int) -> Optional[RiskSnapshot]:
    return session.exec(select(RiskSnapshot).where(RiskSnapshot.student_id == student_id)
                        .order_by(RiskSnapshot.calc_at.desc(), RiskSnapshot.id.desc())).first()


def latest_snapshots(session: Session) -> dict[int, RiskSnapshot]:
    """Последний снимок по каждому студенту одним запросом."""
    sub = (select(RiskSnapshot.student_id, func.max(RiskSnapshot.id).label("mid"))
           .group_by(RiskSnapshot.student_id).subquery())
    rows = session.exec(select(RiskSnapshot).join(sub, RiskSnapshot.id == sub.c.mid)).all()
    return {r.student_id: r for r in rows}


def explain(session: Session, student_id: int) -> dict:
    cfg = load_settings(session)
    res = evaluate(collect_metrics(session, student_id, cfg), cfg)
    return {
        "lessons_held": res.metrics.lessons_held, "absences": res.metrics.absences,
        "absence_rate": res.metrics.absence_rate, "avg_grade": res.metrics.avg_grade,
        "fail_streak": res.metrics.fail_streak,
        "k_att": res.k_att, "k_ser": res.k_ser, "k_avg": res.k_avg,
        "contrib_att": round(100 * cfg["w_attendance"] * res.k_att, 1),
        "contrib_ser": round(100 * cfg["w_streak"] * res.k_ser, 1),
        "contrib_avg": round(100 * cfg["w_average"] * res.k_avg, 1),
        "base_index": res.base_index, "risk_index": res.risk_index, "risk_level": res.level,
        "rules": [{"code": c, "title": RULE_TITLES[c], "details": d} for c, d in res.rules.items()],
    }


__all__ = ["recalculate", "evaluate", "collect_metrics", "explain", "load_settings", "ensure_settings",
           "latest_snapshot", "latest_snapshots", "LogSender", "dispatch", "Metrics", "RULE_TITLES",
           "LEVEL_TITLES", "DEFAULT_SETTINGS", "AlertStatus"]
