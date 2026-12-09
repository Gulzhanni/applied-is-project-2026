"""Журнал: занятия с отметками посещаемости и текущие оценки."""
from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlmodel import Session, select

from app.database.db import get_session
from app.security import EDITORS
from app.database.models import (Attendance, AttendanceMark, Grade, GradeCreate, GradeUpdate, Lesson,
                                 LessonCreate, Student, StudyGroup, Subject)
from app.services import risk

router = APIRouter(prefix="/api", tags=["Журнал"])


@router.get("/lessons")
def list_lessons(group_id: Optional[int] = None, subject_id: Optional[int] = None,
                 date_from: Optional[date] = None, date_to: Optional[date] = None,
                 limit: int = Query(100, ge=1, le=1000), session: Session = Depends(get_session)):
    q = select(Lesson, Subject, StudyGroup).join(Subject).join(StudyGroup)
    if group_id:
        q = q.where(Lesson.group_id == group_id)
    if subject_id:
        q = q.where(Lesson.subject_id == subject_id)
    if date_from:
        q = q.where(Lesson.lesson_date >= date_from)
    if date_to:
        q = q.where(Lesson.lesson_date <= date_to)
    rows = session.exec(q.order_by(Lesson.lesson_date.desc(), Lesson.id.desc()).limit(limit)).all()
    out = []
    for lesson, subj, grp in rows:
        marks = lesson.attendance
        out.append({"id": lesson.id, "date": lesson.lesson_date, "kind": lesson.kind, "subject": subj.name,
                    "group": grp.name, "group_id": grp.id, "marked": len(marks),
                    "absent": sum(1 for m in marks if m.status == "absent")})
    return out


@router.post("/lessons", status_code=status.HTTP_201_CREATED, dependencies=[EDITORS])
def create_lesson(data: LessonCreate, session: Session = Depends(get_session)):
    if not session.get(StudyGroup, data.group_id):
        raise HTTPException(status_code=404, detail="Группа не найдена")
    if not session.get(Subject, data.subject_id):
        raise HTTPException(status_code=404, detail="Дисциплина не найдена")
    lesson = Lesson(group_id=data.group_id, subject_id=data.subject_id, lesson_date=data.lesson_date, kind=data.kind)
    session.add(lesson)
    session.flush()
    group_students = {s.id for s in session.exec(select(Student).where(Student.group_id == data.group_id)).all()}
    marks = {m.student_id: m.status for m in data.marks}
    unknown = set(marks) - group_students
    if unknown:
        session.rollback()
        raise HTTPException(status_code=422, detail=f"Студенты {sorted(unknown)} не из этой группы")
    for sid in group_students:  # кто не отмечен — присутствовал
        session.add(Attendance(lesson_id=lesson.id, student_id=sid, status=marks.get(sid, "present")))
    session.commit()
    result = risk.recalculate(session, student_ids=list(group_students))
    return {"id": lesson.id, "marked": len(group_students), "recalc": result}


@router.get("/lessons/{lesson_id}/attendance")
def lesson_attendance(lesson_id: int, session: Session = Depends(get_session)):
    lesson = session.get(Lesson, lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Занятие не найдено")
    return [{"student_id": a.student_id, "full_name": a.student.full_name, "status": a.status}
            for a in sorted(lesson.attendance, key=lambda a: a.student.full_name)]


@router.put("/lessons/{lesson_id}/attendance", dependencies=[EDITORS])
def update_attendance(lesson_id: int, marks: List[AttendanceMark], session: Session = Depends(get_session)):
    lesson = session.get(Lesson, lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Занятие не найдено")
    for m in marks:
        a = session.get(Attendance, (lesson_id, m.student_id))
        if not a:
            raise HTTPException(status_code=404, detail=f"Нет отметки студента {m.student_id}")
        a.status = m.status
        session.add(a)
    session.commit()
    return risk.recalculate(session, student_ids=[m.student_id for m in marks])


@router.delete("/lessons/{lesson_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[EDITORS])
def delete_lesson(lesson_id: int, session: Session = Depends(get_session)):
    lesson = session.get(Lesson, lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Занятие не найдено")
    session.delete(lesson)
    session.commit()
    return Response(status_code=204)


@router.get("/grades")
def list_grades(student_id: Optional[int] = None, subject_id: Optional[int] = None,
                value: Optional[int] = Query(None, ge=2, le=5), group_id: Optional[int] = None,
                limit: int = Query(100, ge=1, le=1000), session: Session = Depends(get_session)):
    q = select(Grade, Student, Subject).join(Student).join(Subject)
    if student_id:
        q = q.where(Grade.student_id == student_id)
    if subject_id:
        q = q.where(Grade.subject_id == subject_id)
    if value:
        q = q.where(Grade.value == value)
    if group_id:
        q = q.where(Student.group_id == group_id)
    rows = session.exec(q.order_by(Grade.graded_at.desc()).limit(limit)).all()
    return [{"id": g.id, "student_id": s.id, "student": s.full_name, "subject": subj.name,
             "value": g.value, "graded_at": g.graded_at, "comment": g.comment} for g, s, subj in rows]


@router.post("/grades", status_code=status.HTTP_201_CREATED, dependencies=[EDITORS])
def create_grade(data: GradeCreate, session: Session = Depends(get_session)):
    if not session.get(Student, data.student_id):
        raise HTTPException(status_code=404, detail="Студент не найден")
    if not session.get(Subject, data.subject_id):
        raise HTTPException(status_code=404, detail="Дисциплина не найдена")
    g = Grade(student_id=data.student_id, subject_id=data.subject_id, value=data.value,
              graded_at=data.graded_at or datetime.now(), comment=data.comment)
    session.add(g)
    session.commit()
    session.refresh(g)
    recalc = risk.recalculate(session, student_ids=[data.student_id])
    return {"grade": g, "recalc": recalc}


@router.patch("/grades/{grade_id}", dependencies=[EDITORS])
def update_grade(grade_id: int, data: GradeUpdate, session: Session = Depends(get_session)):
    g = session.get(Grade, grade_id)
    if not g:
        raise HTTPException(status_code=404, detail="Оценка не найдена")
    g.sqlmodel_update(data.model_dump(exclude_unset=True, exclude_none=True))
    session.add(g)
    session.commit()
    session.refresh(g)
    risk.recalculate(session, student_ids=[g.student_id])
    return g


@router.delete("/grades/{grade_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[EDITORS])
def delete_grade(grade_id: int, session: Session = Depends(get_session)):
    g = session.get(Grade, grade_id)
    if not g:
        raise HTTPException(status_code=404, detail="Оценка не найдена")
    sid = g.student_id
    session.delete(g)
    session.commit()
    risk.recalculate(session, student_ids=[sid])
    return Response(status_code=204)
