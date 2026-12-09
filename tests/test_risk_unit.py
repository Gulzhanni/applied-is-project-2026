"""Модульные (unit) тесты формулы индекса риска и правил: нормальные, граничные и ошибочные значения."""
import pytest

from app.security import hash_password, password_problems, verify_password
from app.services.risk import DEFAULT_SETTINGS, Metrics, clamp, evaluate

CFG = {k: v for k, (v, _) in DEFAULT_SETTINGS.items()}


def ev(held=10, absent=0, avg=4.0, streak=0):
    return evaluate(Metrics(held, absent, absent / held if held else 0, avg, streak), CFG)


def test_formula_maximum_is_100():
    assert ev(10, 3, 2.0, 3).risk_index == 100


def test_formula_minimum_is_0():
    assert ev(10, 0, 5.0, 0).risk_index == 0


def test_formula_worked_example_from_report():
    # A = 0,30; M = 2,5; S = 1  →  R = 100·(0,45·1 + 0,30·1/3 + 0,25·0,833) = 76
    r = ev(10, 3, 2.5, 1)
    assert r.risk_index == 76 and r.level.value == "high" and r.rules == {}


@pytest.mark.parametrize("absent,fires", [(3, False), (4, True), (2, False), (10, True)])
def test_absence_rule_boundary(absent, fires):
    assert ("ABSENCE_30" in [r.value for r in ev(10, absent).rules]) is fires


def test_absence_rule_needs_min_lessons():
    assert ev(held=2, absent=1).rules == {}          # 50%, но всего 2 занятия
    assert ev(held=6, absent=2).rules != {}          # 33% и 6 занятий


@pytest.mark.parametrize("streak,fires", [(2, False), (3, True), (5, True)])
def test_fail_streak_boundary(streak, fires):
    assert ("FAIL_STREAK_3" in [r.value for r in ev(streak=streak, avg=3.0).rules]) is fires


def test_rule_raises_index_to_70_and_critical():
    r = ev(10, 4, 4.5, 0)
    assert r.base_index < 70 and r.risk_index == 70 and r.level.value == "critical"


def test_no_grades_gives_zero_average_component():
    assert ev(10, 0, None, 0).k_avg == 0


def test_clamp():
    assert clamp(-1) == 0 and clamp(2) == 1 and clamp(0.5) == 0.5


def test_password_hash_and_verify():
    h = hash_password("Secret123")
    assert h.startswith("pbkdf2_sha256$") and "Secret123" not in h
    assert verify_password("Secret123", h) and not verify_password("secret123", h)
    assert hash_password("Secret123") != h  # случайная соль


@pytest.mark.parametrize("pwd,ok", [("Abcdefg1", True), ("short1", False), ("onlyletters", False),
                                    ("12345678", False), ("password1", False)])
def test_password_policy(pwd, ok):
    assert (password_problems(pwd) == []) is ok
