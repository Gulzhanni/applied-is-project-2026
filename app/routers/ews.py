"""Модуль раннего оповещения: пересчёт, дашборд, оповещения, уведомления, настройки, отчёты."""
import csv
import io
from collections import defaultdict
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlmodel import Session, func, select

from app.database.db import get_session
from app.security import ADMIN, EDITORS, WORKERS
from app.database.models import (Alert, AlertStatus, AlertUpdate, Notification, NotificationStatus,
                                 RiskSnapshot, RuleCode, Setting, SettingsUpdate, Student,
                                 StudentStatus, StudyGroup)
from app.services import risk

router = APIRouter(prefix="/api", tags=["Раннее оповещение"])


@router.post("/risk/recalculate", summary="Пересчитать индекс риска всех студентов", dependencies=[EDITORS])
def recalculate(session: Session = Depends(get_session)):
    return risk.recalculate(session)


@router.get("/risk/dashboard", summary="Сводка для главного экрана")
def dashboard(session: Session = Depends(get_session)):
    snaps = risk.latest_snapshots(session)
    students = session.exec(select(Student).where(Student.status == StudentStatus.active)).all()
    levels = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    by_group: dict[str, dict] = defaultdict(lambda: {"critical": 0, "high": 0, "medium": 0, "low": 0, "sum": 0, "n": 0})
    for st in students:
        s = snaps.get(st.id)
        if not s:
            continue
        levels[s.risk_level.value] += 1
        g = by_group[st.group.name]
        g[s.risk_level.value] += 1
        g["sum"] += s.risk_index
        g["n"] += 1
    groups = [{"group": k, **{l: v[l] for l in levels}, "avg_risk": round(v["sum"] / v["n"], 1) if v["n"] else 0}
              for k, v in sorted(by_group.items())]
    # динамика: средний индекс по датам расчёта (последний расчёт каждого дня)
    rows = session.exec(select(RiskSnapshot.calc_at, RiskSnapshot.risk_index, RiskSnapshot.student_id)).all()
    per_day: dict[str, dict[int, int]] = defaultdict(dict)
    for calc_at, idx, sid in sorted(rows, key=lambda r: r[0]):
        per_day[calc_at.date().isoformat()][sid] = idx
    trend = [{"date": d, "avg_risk": round(sum(v.values()) / len(v), 1), "at_risk": sum(1 for x in v.values() if x >= 70)}
             for d, v in sorted(per_day.items())][-30:]
    open_alerts = session.exec(select(func.count(Alert.id)).where(Alert.status != AlertStatus.closed)).one()
    new_alerts = session.exec(select(func.count(Alert.id)).where(Alert.status == AlertStatus.new)).one()
    sent = session.exec(select(func.count(Notification.id)).where(Notification.status == NotificationStatus.sent)).one()
    last = session.exec(select(func.max(RiskSnapshot.calc_at))).one()
    rules = dict(session.exec(select(Alert.rule_code, func.count(Alert.id)).where(Alert.cleared_at.is_(None))
                              .group_by(Alert.rule_code)).all())
    return {"students": len(students), "levels": levels, "groups": groups, "trend": trend,
            "open_alerts": open_alerts, "new_alerts": new_alerts, "notifications_sent": sent,
            "last_calc": last, "active_rules": {k.value if hasattr(k, "value") else k: v for k, v in rules.items()}}


@router.get("/risk/students/{student_id}/history")
def history(student_id: int, session: Session = Depends(get_session)):
    if not session.get(Student, student_id):
        raise HTTPException(status_code=404, detail="Студент не найден")
    return session.exec(select(RiskSnapshot).where(RiskSnapshot.student_id == student_id)
                        .order_by(RiskSnapshot.calc_at)).all()


@router.get("/alerts", summary="Оповещения с фильтрами")
def list_alerts(status: Optional[AlertStatus] = None, rule: Optional[RuleCode] = None,
                group_id: Optional[int] = None, only_open: bool = False,
                session: Session = Depends(get_session)):
    q = select(Alert, Student, StudyGroup).join(Student, Alert.student_id == Student.id).join(StudyGroup)
    if status:
        q = q.where(Alert.status == status)
    if rule:
        q = q.where(Alert.rule_code == rule)
    if group_id:
        q = q.where(Student.group_id == group_id)
    if only_open:
        q = q.where(Alert.cleared_at.is_(None))
    rows = session.exec(q.order_by(Alert.triggered_at.desc(), Alert.id.desc())).all()
    return [{**a.model_dump(), "student": s.full_name, "group": g.name, "rule_title": risk.RULE_TITLES[a.rule_code],
             "notifications": len(a.notifications)} for a, s, g in rows]


@router.patch("/alerts/{alert_id}", summary="Взять в работу / закрыть оповещение", dependencies=[WORKERS])
def update_alert(alert_id: int, data: AlertUpdate, session: Session = Depends(get_session)):
    alert = session.get(Alert, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail="Оповещение не найдено")
    upd = data.model_dump(exclude_unset=True, exclude_none=True)
    if upd.get("status") == AlertStatus.closed and not (upd.get("action_note") or alert.action_note):
        raise HTTPException(status_code=422, detail="Чтобы закрыть оповещение, опишите принятую меру")
    alert.sqlmodel_update(upd)
    session.add(alert)
    session.commit()
    session.refresh(alert)
    return alert


@router.get("/notifications")
def list_notifications(role: Optional[str] = Query(None, pattern="^(curator|student)$"),
                       status: Optional[NotificationStatus] = None, limit: int = Query(200, le=1000),
                       session: Session = Depends(get_session)):
    q = select(Notification)
    if role:
        q = q.where(Notification.recipient_role == role)
    if status:
        q = q.where(Notification.status == status)
    return session.exec(q.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit)).all()


@router.get("/settings")
def get_settings(session: Session = Depends(get_session)):
    risk.ensure_settings(session)
    return session.exec(select(Setting)).all()


@router.patch("/settings", dependencies=[ADMIN])
def update_settings(data: SettingsUpdate, session: Session = Depends(get_session)):
    upd = data.model_dump(exclude_unset=True, exclude_none=True)
    cfg = risk.load_settings(session)
    cfg.update({k: float(v) for k, v in upd.items()})
    if abs(cfg["w_attendance"] + cfg["w_streak"] + cfg["w_average"] - 1) > 0.001:
        raise HTTPException(status_code=422, detail="Сумма весов должна быть равна 1")
    if cfg["level_medium"] >= cfg["level_high"]:
        raise HTTPException(status_code=422, detail="Граница «Средний» должна быть меньше границы «Высокий»")
    for k, v in upd.items():
        s = session.get(Setting, k)
        s.value = float(v)
        session.add(s)
    session.commit()
    return session.exec(select(Setting)).all()


@router.get("/reports/risk.csv", summary="Выгрузка рейтинга риска в CSV (Excel)")
def risk_csv(group_id: Optional[int] = None, session: Session = Depends(get_session)):
    snaps = risk.latest_snapshots(session)
    q = select(Student)
    if group_id:
        q = q.where(Student.group_id == group_id)
    buf = io.StringIO()
    buf.write("﻿")
    w = csv.writer(buf, delimiter=";")
    w.writerow(["ФИО", "Группа", "E-mail", "Индекс риска", "Уровень", "Пропуски, %", "Средний балл", "Серия «2»"])
    for st in session.exec(q).all():
        s = snaps.get(st.id)
        safe = lambda v: f"'{v}" if isinstance(v, str) and v[:1] in "=+-@" else v  # защита от CSV-инъекций
        w.writerow([safe(st.full_name), st.group.name, safe(st.email),
                    s.risk_index if s else "", risk.LEVEL_TITLES[s.risk_level.value] if s else "",
                    f"{s.absence_rate * 100:.0f}" if s else "", s.avg_grade if s and s.avg_grade else "",
                    s.fail_streak if s else ""])
    name = f"risk_report_{datetime.now():%Y%m%d}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv; charset=utf-8",
                             headers={"Content-Disposition": f"attachment; filename={name}"})
