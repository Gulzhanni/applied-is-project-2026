"""CRUD студентов + фильтрация и карточка с объяснением индекса риска."""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.database.db import get_session
from app.security import ADMIN, EDITORS
from app.database.models import (Alert, Attendance, AttendanceStatus, Grade, Lesson, RiskLevel,
                                 RiskSnapshot, Student, StudentCreate, StudentRead, StudentStatus,
                                 StudentUpdate, StudyGroup, Subject)
from app.services import risk

router = APIRouter(prefix="/api/students", tags=["Студенты"])


def to_read(st: Student, snap: Optional[RiskSnapshot]) -> StudentRead:
    return StudentRead(
        id=st.id, full_name=st.full_name, email=st.email, group_id=st.group_id,
        group_name=st.group.name if st.group else None, status=st.status,
        risk_index=snap.risk_index if snap else None, risk_level=snap.risk_level if snap else None,
        absence_rate=snap.absence_rate if snap else None, avg_grade=snap.avg_grade if snap else None,
        fail_streak=snap.fail_streak if snap else None)


def get_or_404(session: Session, student_id: int) -> Student:
    st = session.get(Student, student_id)
    if not st:
        raise HTTPException(status_code=404, detail=f"Студент с id={student_id} не найден")
    return st


@router.get("", response_model=List[StudentRead], summary="Список студентов с фильтрами")
def list_students(
    search: Optional[str] = Query(None, description="Поиск по части ФИО или e-mail"),
    group_id: Optional[int] = Query(None, gt=0),
    status_: Optional[StudentStatus] = Query(None, alias="status"),
    risk_level: Optional[RiskLevel] = None,
    min_risk: Optional[int] = Query(None, ge=0, le=100),
    max_risk: Optional[int] = Query(None, ge=0, le=100),
    sort: str = Query("risk", pattern="^(risk|name|group)$"),
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
):
    q = select(Student)
    if search:
        like = f"%{search.strip()}%"  # параметризованный запрос: без конкатенации SQL
        q = q.where(col(Student.full_name).ilike(like) | col(Student.email).ilike(like))
    if group_id:
        q = q.where(Student.group_id == group_id)
    if status_:
        q = q.where(Student.status == status_)
    students = session.exec(q).all()
    snaps = risk.latest_snapshots(session)
    rows = [to_read(s, snaps.get(s.id)) for s in students]
    if risk_level:
        rows = [r for r in rows if r.risk_level == risk_level]
    if min_risk is not None:
        rows = [r for r in rows if (r.risk_index or 0) >= min_risk]
    if max_risk is not None:
        rows = [r for r in rows if (r.risk_index or 0) <= max_risk]
    order = {"critical": 0, "high": 1, "medium": 2, "low": 3, None: 4}
    if sort == "risk":
        rows.sort(key=lambda r: (order[r.risk_level.value if r.risk_level else None], -(r.risk_index or 0)))
    elif sort == "name":
        rows.sort(key=lambda r: r.full_name)
    else:
        rows.sort(key=lambda r: (r.group_name or "", r.full_name))
    return rows[offset: offset + limit]


@router.get("/{student_id}", summary="Карточка студента")
def get_student(student_id: int, session: Session = Depends(get_session)):
    st = get_or_404(session, student_id)
    snap = risk.latest_snapshot(session, st.id)
    grades = session.exec(select(Grade, Subject).join(Subject).where(Grade.student_id == st.id)
                          .order_by(Grade.graded_at.desc())).all()
    att = session.exec(select(Attendance, Lesson, Subject).join(Lesson, Attendance.lesson_id == Lesson.id)
                       .join(Subject, Lesson.subject_id == Subject.id)
                       .where(Attendance.student_id == st.id).order_by(Lesson.lesson_date)).all()
    by_subject: dict[str, dict] = {}
    for a, lesson, subj in att:
        d = by_subject.setdefault(subj.name, {"subject": subj.name, "held": 0, "absent": 0, "excused": 0})
        d["held"] += 1
        if a.status == AttendanceStatus.absent:
            d["absent"] += 1
        elif a.status == AttendanceStatus.excused:
            d["excused"] += 1
    history = session.exec(select(RiskSnapshot).where(RiskSnapshot.student_id == st.id)
                           .order_by(RiskSnapshot.calc_at)).all()
    alerts = session.exec(select(Alert).where(Alert.student_id == st.id).order_by(Alert.triggered_at.desc())).all()
    curator = st.group.curator if st.group else None
    return {
        "student": to_read(st, snap),
        "curator": {"full_name": curator.full_name, "email": curator.email} if curator else None,
        "explain": risk.explain(session, st.id),
        "grades": [{"id": g.id, "subject": s.name, "subject_id": s.id, "value": g.value,
                    "graded_at": g.graded_at, "comment": g.comment} for g, s in grades],
        "attendance": [{"date": l.lesson_date, "subject": s.name, "status": a.status} for a, l, s in att],
        "attendance_by_subject": list(by_subject.values()),
        "history": [{"calc_at": h.calc_at, "risk_index": h.risk_index, "risk_level": h.risk_level} for h in history],
        "alerts": alerts,
    }


@router.post("", response_model=StudentRead, status_code=status.HTTP_201_CREATED, summary="Добавить студента", dependencies=[EDITORS])
def create_student(data: StudentCreate, session: Session = Depends(get_session)):
    if not session.get(StudyGroup, data.group_id):
        raise HTTPException(status_code=404, detail=f"Группа с id={data.group_id} не найдена")
    st = Student.model_validate(data)
    session.add(st)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="Студент с таким e-mail уже есть")
    session.refresh(st)
    return to_read(st, None)


@router.patch("/{student_id}", response_model=StudentRead, summary="Частично изменить студента", dependencies=[EDITORS])
def update_student(student_id: int, data: StudentUpdate, session: Session = Depends(get_session)):
    st = get_or_404(session, student_id)
    update = data.model_dump(exclude_unset=True, exclude_none=True)
    if "group_id" in update and not session.get(StudyGroup, update["group_id"]):
        raise HTTPException(status_code=404, detail="Группа не найдена")
    st.sqlmodel_update(update)
    session.add(st)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="Студент с таким e-mail уже есть")
    session.refresh(st)
    return to_read(st, risk.latest_snapshot(session, st.id))


@router.delete("/{student_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Удалить студента", dependencies=[ADMIN])
def delete_student(student_id: int, session: Session = Depends(get_session)):
    st = get_or_404(session, student_id)
    session.delete(st)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/{student_id}", response_model=StudentRead, summary="Полностью заменить данные студента",
            dependencies=[EDITORS])
def replace_student(student_id: int, data: StudentCreate, session: Session = Depends(get_session)):
    st = get_or_404(session, student_id)
    if not session.get(StudyGroup, data.group_id):
        raise HTTPException(status_code=404, detail="Группа не найдена")
    st.sqlmodel_update(data.model_dump())
    session.add(st)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="Студент с таким e-mail уже есть")
    session.refresh(st)
    return to_read(st, risk.latest_snapshot(session, st.id))
