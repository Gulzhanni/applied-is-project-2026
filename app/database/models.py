"""ORM-модели (SQLModel) информационной системы «АРМ Тьютора: Система раннего оповещения».

Таблицы журнала (исходные данные): Curator, StudyGroup, Student, Subject, Lesson, Attendance, Grade.
Таблицы модуля раннего оповещения: Setting, RiskSnapshot, Alert, Notification.
"""

from datetime import date, datetime
from enum import Enum
from typing import List, Optional

from pydantic import EmailStr, NaiveDatetime, field_validator
from sqlalchemy import Index, text
from sqlmodel import Field, Relationship, SQLModel


# ------------------------------------------------------------------ перечисления
class StudentStatus(str, Enum):
    active = "active"
    academic_leave = "academic_leave"
    expelled = "expelled"


class AttendanceStatus(str, Enum):
    present = "present"
    late = "late"
    absent = "absent"
    excused = "excused"


class LessonKind(str, Enum):
    lecture = "lecture"
    practice = "practice"
    lab = "lab"


class RiskLevel(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class RuleCode(str, Enum):
    ABSENCE_30 = "ABSENCE_30"
    FAIL_STREAK_3 = "FAIL_STREAK_3"


class AlertStatus(str, Enum):
    new = "new"
    in_progress = "in_progress"
    closed = "closed"


class NotificationStatus(str, Enum):
    queued = "queued"
    sent = "sent"
    failed = "failed"


# ------------------------------------------------------------------ журнал
class Curator(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    full_name: str = Field(index=True)
    email: str = Field(unique=True)
    phone: Optional[str] = None

    groups: List["StudyGroup"] = Relationship(back_populates="curator")


class StudyGroup(SQLModel, table=True):
    __tablename__ = "study_group"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True, index=True)
    course: int = Field(default=1, ge=1, le=6)
    curator_id: int = Field(foreign_key="curator.id")

    curator: Optional[Curator] = Relationship(back_populates="groups")
    students: List["Student"] = Relationship(back_populates="group")
    lessons: List["Lesson"] = Relationship(back_populates="group")


class Student(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    full_name: str = Field(index=True)
    email: str = Field(unique=True)
    group_id: int = Field(foreign_key="study_group.id", index=True)
    status: StudentStatus = Field(default=StudentStatus.active)
    created_at: NaiveDatetime = Field(default_factory=datetime.now)

    group: Optional[StudyGroup] = Relationship(back_populates="students")
    attendance: List["Attendance"] = Relationship(
        back_populates="student", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    grades: List["Grade"] = Relationship(
        back_populates="student", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    snapshots: List["RiskSnapshot"] = Relationship(
        back_populates="student", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    alerts: List["Alert"] = Relationship(
        back_populates="student", sa_relationship_kwargs={"cascade": "all, delete-orphan"})


class Subject(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    credits: int = Field(default=5, ge=1, le=15)

    lessons: List["Lesson"] = Relationship(back_populates="subject")
    grades: List["Grade"] = Relationship(back_populates="subject")


class Lesson(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    group_id: int = Field(foreign_key="study_group.id", index=True)
    subject_id: int = Field(foreign_key="subject.id")
    lesson_date: date
    kind: LessonKind = Field(default=LessonKind.lecture)

    group: Optional[StudyGroup] = Relationship(back_populates="lessons")
    subject: Optional[Subject] = Relationship(back_populates="lessons")
    attendance: List["Attendance"] = Relationship(
        back_populates="lesson", sa_relationship_kwargs={"cascade": "all, delete-orphan"})


class Attendance(SQLModel, table=True):
    lesson_id: int = Field(foreign_key="lesson.id", primary_key=True)
    student_id: int = Field(foreign_key="student.id", primary_key=True, index=True)
    status: AttendanceStatus = Field(default=AttendanceStatus.present)

    lesson: Optional[Lesson] = Relationship(back_populates="attendance")
    student: Optional[Student] = Relationship(back_populates="attendance")


class Grade(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    student_id: int = Field(foreign_key="student.id", index=True)
    subject_id: int = Field(foreign_key="subject.id")
    value: int = Field(ge=2, le=5)
    graded_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)
    comment: Optional[str] = None

    student: Optional[Student] = Relationship(back_populates="grades")
    subject: Optional[Subject] = Relationship(back_populates="grades")


# ------------------------------------------------------------------ модуль EWS
class Setting(SQLModel, table=True):
    key: str = Field(primary_key=True)
    value: float
    description: str = ""


class RiskSnapshot(SQLModel, table=True):
    __tablename__ = "risk_snapshot"
    id: Optional[int] = Field(default=None, primary_key=True)
    student_id: int = Field(foreign_key="student.id", index=True)
    calc_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)
    lessons_held: int
    absences: int
    absence_rate: float
    avg_grade: Optional[float] = None
    fail_streak: int
    risk_index: int
    risk_level: RiskLevel

    student: Optional[Student] = Relationship(back_populates="snapshots")


class Alert(SQLModel, table=True):
    """Эпизод срабатывания правила. Пока cleared_at пуст — повторных уведомлений нет."""
    __table_args__ = (
        Index("ux_alert_open", "student_id", "rule_code", unique=True,
              sqlite_where=text("cleared_at IS NULL"), postgresql_where=text("cleared_at IS NULL")),
    )
    id: Optional[int] = Field(default=None, primary_key=True)
    student_id: int = Field(foreign_key="student.id", index=True)
    rule_code: RuleCode
    triggered_at: NaiveDatetime = Field(default_factory=datetime.now)
    details: str
    risk_index: int
    status: AlertStatus = Field(default=AlertStatus.new)
    action_note: Optional[str] = None
    cleared_at: Optional[NaiveDatetime] = None

    student: Optional[Student] = Relationship(back_populates="alerts")
    notifications: List["Notification"] = Relationship(
        back_populates="alert", sa_relationship_kwargs={"cascade": "all, delete-orphan"})


class Notification(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    alert_id: int = Field(foreign_key="alert.id", index=True)
    recipient_role: str  # curator | student
    recipient_name: str
    recipient_email: str
    channel: str = "email"
    subject: str
    body: str
    status: NotificationStatus = Field(default=NotificationStatus.queued)
    attempts: int = 0
    created_at: NaiveDatetime = Field(default_factory=datetime.now)
    sent_at: Optional[NaiveDatetime] = None

    alert: Optional[Alert] = Relationship(back_populates="notifications")


# ------------------------------------------------------------------ схемы API (Pydantic)
class StudentCreate(SQLModel):
    full_name: str = Field(min_length=3, max_length=120)
    email: EmailStr
    group_id: int = Field(gt=0)
    status: StudentStatus = StudentStatus.active

    @field_validator("full_name")
    @classmethod
    def name_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("ФИО не может быть пустым")
        return " ".join(v.split())


class StudentUpdate(SQLModel):
    full_name: Optional[str] = Field(default=None, min_length=3, max_length=120)
    email: Optional[EmailStr] = None
    group_id: Optional[int] = Field(default=None, gt=0)
    status: Optional[StudentStatus] = None


class StudentRead(SQLModel):
    id: int
    full_name: str
    email: str
    group_id: int
    group_name: Optional[str] = None
    status: StudentStatus
    risk_index: Optional[int] = None
    risk_level: Optional[RiskLevel] = None
    absence_rate: Optional[float] = None
    avg_grade: Optional[float] = None
    fail_streak: Optional[int] = None


class GroupCreate(SQLModel):
    name: str = Field(min_length=2, max_length=20)
    course: int = Field(default=1, ge=1, le=6)
    curator_id: int = Field(gt=0)


class CuratorCreate(SQLModel):
    full_name: str = Field(min_length=3)
    email: EmailStr
    phone: Optional[str] = None


class SubjectCreate(SQLModel):
    name: str = Field(min_length=2)
    credits: int = Field(default=5, ge=1, le=15)


class GradeCreate(SQLModel):
    student_id: int = Field(gt=0)
    subject_id: int = Field(gt=0)
    value: int = Field(ge=2, le=5)
    graded_at: Optional[NaiveDatetime] = None
    comment: Optional[str] = None


class GradeUpdate(SQLModel):
    value: Optional[int] = Field(default=None, ge=2, le=5)
    comment: Optional[str] = None


class AttendanceMark(SQLModel):
    student_id: int
    status: AttendanceStatus


class LessonCreate(SQLModel):
    group_id: int = Field(gt=0)
    subject_id: int = Field(gt=0)
    lesson_date: date
    kind: LessonKind = LessonKind.lecture
    marks: List[AttendanceMark] = []


class AlertUpdate(SQLModel):
    status: Optional[AlertStatus] = None
    action_note: Optional[str] = Field(default=None, max_length=1000)


class SettingsUpdate(SQLModel):
    absence_threshold: Optional[float] = Field(default=None, gt=0, lt=1)
    min_lessons: Optional[int] = Field(default=None, ge=1, le=100)
    fail_streak_threshold: Optional[int] = Field(default=None, ge=2, le=10)
    count_excused: Optional[bool] = None
    w_attendance: Optional[float] = Field(default=None, ge=0, le=1)
    w_streak: Optional[float] = Field(default=None, ge=0, le=1)
    w_average: Optional[float] = Field(default=None, ge=0, le=1)
    level_medium: Optional[int] = Field(default=None, ge=1, le=99)
    level_high: Optional[int] = Field(default=None, ge=1, le=100)


# ------------------------------------------------------------------ пользователи и доступ (ЛР №8)
class UserRole(str, Enum):
    admin = "admin"      # настройки модуля, пользователи, удаление
    tutor = "tutor"      # журнал, студенты, оповещения
    curator = "curator"  # просмотр и работа с оповещениями


class User(SQLModel, table=True):
    __tablename__ = "app_user"
    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(unique=True, index=True)
    full_name: str
    role: UserRole = Field(default=UserRole.curator)
    password_hash: str
    is_active: bool = True
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class AuthToken(SQLModel, table=True):
    __tablename__ = "auth_token"
    token_hash: str = Field(primary_key=True)  # в БД хранится только SHA-256 токена
    user_id: int = Field(foreign_key="app_user.id", index=True)
    expires_at: NaiveDatetime


class LoginRequest(SQLModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=128)


class UserCreate(SQLModel):
    username: str = Field(min_length=3, max_length=50, regex=r"^[a-zA-Z0-9_.-]+$")
    full_name: str = Field(min_length=3, max_length=120)
    role: UserRole = UserRole.curator
    password: str = Field(min_length=1, max_length=128)


class UserRead(SQLModel):
    id: int
    username: str
    full_name: str
    role: UserRole
    is_active: bool
