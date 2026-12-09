"""Справочники: кураторы, группы, дисциплины."""
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, func, select

from app.database.db import get_session
from app.security import ADMIN
from app.database.models import (Curator, CuratorCreate, GroupCreate, Student, StudyGroup, Subject,
                                 SubjectCreate)

router = APIRouter(prefix="/api", tags=["Справочники"])


def _commit(session: Session, obj, conflict: str):
    session.add(obj)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail=conflict)
    session.refresh(obj)
    return obj


@router.get("/curators", response_model=List[Curator])
def list_curators(session: Session = Depends(get_session)):
    return session.exec(select(Curator).order_by(Curator.full_name)).all()


@router.post("/curators", response_model=Curator, status_code=status.HTTP_201_CREATED, dependencies=[ADMIN])
def create_curator(data: CuratorCreate, session: Session = Depends(get_session)):
    return _commit(session, Curator.model_validate(data), "Куратор с таким e-mail уже есть")


@router.get("/groups")
def list_groups(session: Session = Depends(get_session)):
    counts = dict(session.exec(select(Student.group_id, func.count(Student.id)).group_by(Student.group_id)).all())
    groups = session.exec(select(StudyGroup).order_by(StudyGroup.name)).all()
    return [{"id": g.id, "name": g.name, "course": g.course, "curator_id": g.curator_id,
             "curator_name": g.curator.full_name if g.curator else None,
             "students": counts.get(g.id, 0)} for g in groups]


@router.post("/groups", response_model=StudyGroup, status_code=status.HTTP_201_CREATED, dependencies=[ADMIN])
def create_group(data: GroupCreate, session: Session = Depends(get_session)):
    if not session.get(Curator, data.curator_id):
        raise HTTPException(status_code=404, detail="Куратор не найден")
    return _commit(session, StudyGroup.model_validate(data), "Группа с таким названием уже есть")


@router.get("/subjects", response_model=List[Subject])
def list_subjects(session: Session = Depends(get_session)):
    return session.exec(select(Subject).order_by(Subject.name)).all()


@router.post("/subjects", response_model=Subject, status_code=status.HTTP_201_CREATED, dependencies=[ADMIN])
def create_subject(data: SubjectCreate, session: Session = Depends(get_session)):
    return _commit(session, Subject.model_validate(data), "Такая дисциплина уже есть")
