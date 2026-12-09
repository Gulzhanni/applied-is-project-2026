"""Точка входа FastAPI бэкенда «АРМ Тьютора: Система раннего оповещения»."""
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session, select

from app.database.db import engine, init_db
from app.database.models import Student
from app.routers import auth, catalog, ews, journal, students
from app.security import ANY_USER, ensure_default_users
from app.services.risk import ensure_settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ews")
WEB_DIR = Path(__file__).parent / "web"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with Session(engine) as session:
        ensure_settings(session)
        ensure_default_users(session)
        if session.exec(select(Student)).first() is None:  # пустая БД — наполняем демо-данными
            from seed import seed
            seed(session)
    yield


app = FastAPI(
    title="АРМ Тьютора — Система раннего оповещения (EWS)",
    description="Вариант 14. Индекс риска отчисления по посещаемости и оценкам; "
                "уведомления куратору и студенту при >30% пропусков или трёх двойках подряд.\n\n"
                "Авторизация: POST /api/auth/login → кнопка **Authorize** → Bearer-токен.",
    version="1.1.0",
    lifespan=lifespan,
)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:8501", "http://127.0.0.1:8501"],
                   allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    # синтаксически неверный JSON — 400 Bad Request; верный JSON с неверными полями — 422
    code = 400 if any(e.get("type") == "json_invalid" for e in errors) else 422
    detail = [{"loc": e.get("loc"), "msg": e.get("msg"), "type": e.get("type")} for e in errors]
    return JSONResponse(status_code=code, content={"detail": detail})


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("unhandled error on %s %s", request.method, request.url.path)
    # клиенту — без трассировки, путей к файлам и SQL
    return JSONResponse(status_code=500, content={"detail": "Внутренняя ошибка сервера"})


app.include_router(auth.router)
for r in (students.router, catalog.router, journal.router, ews.router):
    app.include_router(r, dependencies=[ANY_USER])


@app.get("/api/health", tags=["Сервис"])
def health():
    return {"status": "ok", "service": "ews-tutor"}


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(WEB_DIR / "index.html")
