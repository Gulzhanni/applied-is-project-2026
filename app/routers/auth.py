"""Вход, выход, текущий пользователь и управление пользователями."""
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.database.db import get_session
from app.database.models import LoginRequest, User, UserCreate, UserRead
from app.security import ADMIN, authenticate, bearer, current_user, hash_password, password_problems, revoke

router = APIRouter(prefix="/api", tags=["Авторизация"])


@router.post("/auth/login", summary="Вход: возвращает Bearer-токен")
def login(data: LoginRequest, session: Session = Depends(get_session)):
    token = authenticate(session, data.username.strip(), data.password)
    user = session.exec(select(User).where(User.username == data.username.strip())).first()
    return {"access_token": token, "token_type": "bearer",  # nosec B105 — тип токена, не пароль
            "user": UserRead.model_validate(user, from_attributes=True)}


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(creds: HTTPAuthorizationCredentials = Depends(bearer), _: User = Depends(current_user),
           session: Session = Depends(get_session)):
    revoke(session, creds.credentials)


@router.get("/auth/me", response_model=UserRead)
def me(user: User = Depends(current_user)):
    return user


@router.get("/users", response_model=List[UserRead], dependencies=[ADMIN])
def list_users(session: Session = Depends(get_session)):
    return session.exec(select(User).order_by(User.id)).all()


@router.post("/users", response_model=UserRead, status_code=status.HTTP_201_CREATED, dependencies=[ADMIN])
def create_user(data: UserCreate, session: Session = Depends(get_session)):
    problems = password_problems(data.password, data.username)
    if problems:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Слабый пароль: " + "; ".join(problems))
    user = User(username=data.username, full_name=data.full_name, role=data.role,
                password_hash=hash_password(data.password))
    session.add(user)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Такой логин уже есть")
    session.refresh(user)
    return user
