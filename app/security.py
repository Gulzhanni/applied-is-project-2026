"""Аутентификация и авторизация (ЛР №8).

- Пароли: PBKDF2-HMAC-SHA256, 200 000 итераций, случайная соль (стандартная библиотека).
- Токен: Bearer, 256 бит случайности; в БД хранится только SHA-256 хэш, срок жизни 8 часов.
- Роли: admin > tutor > curator. Проверка через зависимость require_roles(...).
- Защита от перебора: 5 неудачных попыток входа → блокировка логина на 5 минут.
- Пароль и токен никогда не пишутся в лог.
"""
import hashlib
import hmac
import logging
import re
import secrets
import time
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlmodel import Session, select

from app.database.db import get_session
from app.database.models import AuthToken, User, UserRole

log = logging.getLogger("ews.auth")
ITERATIONS = 200_000
TOKEN_TTL = timedelta(hours=8)
MAX_FAILS, LOCK_SECONDS = 5, 300
COMMON_PASSWORDS = {"password", "12345678", "123456789", "qwerty123", "11111111", "admin123", "password1", "qwertyui"}
_fails: dict[str, list[float]] = defaultdict(list)
bearer = HTTPBearer(auto_error=False)


def hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iters, salt, digest = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), int(iters))
        return hmac.compare_digest(dk.hex(), digest)
    except (ValueError, TypeError):
        return False


def password_problems(password: str, username: str = "") -> list[str]:
    """Политика паролей: возвращает список нарушений (пустой — пароль надёжный)."""
    problems = []
    if len(password) < 8:
        problems.append("не короче 8 символов")
    if not re.search(r"[A-Za-zА-Яа-я]", password) or not re.search(r"\d", password):
        problems.append("должен содержать буквы и цифры")
    if password.lower() in COMMON_PASSWORDS:
        problems.append("слишком распространённый пароль")
    if username and username.lower() in password.lower():
        problems.append("не должен содержать логин")
    return problems


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def is_locked(username: str) -> bool:
    now = time.monotonic()
    _fails[username] = [t for t in _fails[username] if now - t < LOCK_SECONDS]
    return len(_fails[username]) >= MAX_FAILS


def authenticate(session: Session, username: str, password: str) -> str:
    """Проверяет логин/пароль и выдаёт токен. Сообщение об ошибке одинаковое для любых причин."""
    if is_locked(username):
        log.warning("login locked for user=%s", username)
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много попыток входа, попробуйте через 5 минут")
    user = session.exec(select(User).where(User.username == username)).first()
    if not user or not user.is_active or not verify_password(password, user.password_hash):
        _fails[username].append(time.monotonic())
        log.info("login failed for user=%s", username)  # пароль в лог не пишем
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Неверный логин или пароль")
    _fails.pop(username, None)
    token = secrets.token_urlsafe(32)
    session.add(AuthToken(token_hash=_token_hash(token), user_id=user.id, expires_at=datetime.now() + TOKEN_TTL))
    session.commit()
    log.info("login ok user=%s role=%s", user.username, user.role.value)
    return token


def revoke(session: Session, token: str) -> None:
    t = session.get(AuthToken, _token_hash(token))
    if t:
        session.delete(t)
        session.commit()


def current_user(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
                 session: Session = Depends(get_session)) -> User:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Требуется авторизация",
                                 headers={"WWW-Authenticate": "Bearer"})
    if not creds or creds.scheme.lower() != "bearer":
        raise unauthorized
    tok = session.get(AuthToken, _token_hash(creds.credentials))
    if not tok or tok.expires_at < datetime.now():
        raise unauthorized
    user = session.get(User, tok.user_id)
    if not user or not user.is_active:
        raise unauthorized
    return user


def require_roles(*roles: UserRole):
    def checker(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав для этого действия")
        return user
    return checker


ANY_USER = Depends(current_user)
EDITORS = Depends(require_roles(UserRole.admin, UserRole.tutor))
ADMIN = Depends(require_roles(UserRole.admin))
WORKERS = Depends(require_roles(UserRole.admin, UserRole.tutor, UserRole.curator))


def ensure_default_users(session: Session) -> None:
    """Демо-пользователи учебного стенда. В рабочей среде пароли задаются через переменные окружения."""
    import os
    defaults = [
        ("admin", "Администратор системы", UserRole.admin, os.getenv("ADMIN_PASSWORD", "Admin2026!")),
        ("tutor", "Тьютор кафедры ИС", UserRole.tutor, os.getenv("TUTOR_PASSWORD", "Tutor2026!")),
        ("curator", "Ахметова Гульнара Сериковна", UserRole.curator, os.getenv("CURATOR_PASSWORD", "Curator2026!")),
    ]
    for username, name, role, pwd in defaults:
        if not session.exec(select(User).where(User.username == username)).first():
            session.add(User(username=username, full_name=name, role=role, password_hash=hash_password(pwd)))
    session.commit()
