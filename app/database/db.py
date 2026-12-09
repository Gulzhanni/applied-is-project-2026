"""Настройка подключения к БД (engine) и фабрика сессий для внедрения зависимостей."""
import os
from pathlib import Path

from sqlmodel import Session, SQLModel, create_engine

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB = ROOT / "data" / "database.db"

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB}")
ECHO = os.getenv("SQL_ECHO", "0") == "1"  # SQL_ECHO=1 печатает SQL-запросы в консоль

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, echo=ECHO, connect_args=connect_args)


def init_db(bind=None) -> None:
    """Создаёт все таблицы, описанные в models.py."""
    from app.database import models  # noqa: F401  регистрирует модели в metadata

    if (bind or engine).url.drivername.startswith("sqlite"):
        db_path = (bind or engine).url.database
        if db_path and db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    SQLModel.metadata.create_all(bind or engine)


def get_session():
    """Генератор сессий для Depends(get_session): сессия закрывается после ответа."""
    with Session(engine) as session:
        yield session
