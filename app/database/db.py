"""Настройка подключения к БД (engine) и фабрика сессий для внедрения зависимостей."""
import os
from pathlib import Path

from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB = ROOT / "data" / "database.db"

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB}")
ECHO = os.getenv("SQL_ECHO", "0") == "1"  # SQL_ECHO=1 печатает SQL-запросы в консоль

IS_SQLITE = DATABASE_URL.startswith("sqlite")
# timeout — сколько секунд SQLite ждёт снятия блокировки записи вместо ошибки "database is locked"
connect_args = {"check_same_thread": False, "timeout": 30} if IS_SQLITE else {}

# Пул соединений рассчитан на пул потоков FastAPI (40 потоков для sync-эндпоинтов).
# Дефект ЛР8: при 100 пользователях пул по умолчанию (5 + 10) исчерпывался -> QueuePool TimeoutError -> 500.
POOL_SIZE = int(os.getenv("DB_POOL_SIZE", "20"))
MAX_OVERFLOW = int(os.getenv("DB_MAX_OVERFLOW", "30"))
engine = create_engine(DATABASE_URL, echo=ECHO, connect_args=connect_args,
                       pool_size=POOL_SIZE, max_overflow=MAX_OVERFLOW, pool_timeout=30, pool_pre_ping=True)


if IS_SQLITE:
    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _record):
        """WAL: чтение не блокируется записью; NORMAL — быстрее фиксация транзакций."""
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.close()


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
