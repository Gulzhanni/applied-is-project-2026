"""Streamlit-интерфейс АРМ Тьютора (ЛР №5). Работает только через HTTP-запросы к FastAPI бэкенду.

Запуск: streamlit run app/frontend/ui.py   (бэкенд должен быть запущен на порту 8000)
"""
import os

import pandas as pd
import requests
import streamlit as st

BASE_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8000")
LEVELS = {"critical": "🔴 Критический", "high": "🟠 Высокий", "medium": "🟡 Средний", "low": "🟢 Низкий"}

st.set_page_config(page_title="АРМ Тьютора — EWS", page_icon="⚠️", layout="wide")


def api(method: str, path: str, **kw):
    try:
        headers = {"Authorization": f"Bearer {st.session_state['token']}"} if st.session_state.get("token") else {}
        r = requests.request(method, f"{BASE_URL}/api{path}", timeout=10, headers=headers, **kw)
    except requests.ConnectionError:
        st.error(f"Бэкенд недоступен по адресу {BASE_URL}. Запустите: uvicorn app.main:app --reload")
        st.stop()
    if r.status_code == 401:
        st.session_state.pop("token", None)
        st.warning("Сессия истекла, войдите снова")
        st.stop()
    if r.status_code >= 400:
        st.error(f"Ошибка {r.status_code}: {r.json().get('detail', r.text)}")
        return None
    return r.json() if r.content else None


if not st.session_state.get("token"):
    st.title("⚠️ АРМ Тьютора — вход")
    with st.form("login"):
        u = st.text_input("Логин")
        p = st.text_input("Пароль", type="password")
        if st.form_submit_button("Войти"):
            r = requests.post(f"{BASE_URL}/api/auth/login", json={"username": u, "password": p}, timeout=10)
            if r.ok:
                st.session_state["token"] = r.json()["access_token"]
                st.session_state["user"] = r.json()["user"]
                st.rerun()
            else:
                st.error("Неверный логин или пароль")
    st.stop()

with st.sidebar:
    st.title("⚠️ АРМ Тьютора")
    st.caption(f"Вы вошли как {st.session_state['user']['full_name']} ({st.session_state['user']['role']})")
    if st.button("Выйти"):
        api("POST", "/auth/logout")
        st.session_state.clear()
        st.rerun()
    st.caption("Система раннего оповещения об отчислении · вариант 14")
    st.markdown("**Правила:**\n- П1: пропущено > 30% занятий\n- П2: три двойки подряд\n\n"
                "При срабатывании письмо уходит куратору и студенту.")
    st.markdown(f"API: [{BASE_URL}/docs]({BASE_URL}/docs)")
    if st.button("⟳ Пересчитать риск", use_container_width=True):
        res = api("POST", "/risk/recalculate")
        if res:
            st.success(f"Пересчитано {res['students']} студентов, новых оповещений: {res['new_alerts']}")

st.title("Система раннего оповещения")
dash = api("GET", "/risk/dashboard")
c = st.columns(5)
c[0].metric("Студентов", dash["students"])
c[1].metric("Критический", dash["levels"]["critical"])
c[2].metric("Высокий", dash["levels"]["high"])
c[3].metric("Средний", dash["levels"]["medium"])
c[4].metric("Открытых оповещений", dash["open_alerts"])

tab1, tab2, tab3, tab4 = st.tabs(["Студенты", "Добавить студента", "Оценка", "Оповещения"])
groups = api("GET", "/groups") or []
gmap = {g["name"]: g["id"] for g in groups}

with tab1:
    col1, col2, col3 = st.columns([2, 1, 1])
    search = col1.text_input("Поиск по ФИО или e-mail")
    group = col2.selectbox("Группа", ["Все"] + list(gmap))
    level = col3.selectbox("Уровень риска", ["Все"] + list(LEVELS))
    params = {"search": search or None, "group_id": gmap.get(group), "risk_level": None if level == "Все" else level}
    rows = api("GET", "/students", params={k: v for k, v in params.items() if v}) or []
    df = pd.DataFrame(rows)
    if df.empty:
        st.info("Ничего не найдено")
    else:
        df["risk_level"] = df["risk_level"].map(LEVELS)
        df["absence_rate"] = (df["absence_rate"] * 100).round(0)
        st.dataframe(df[["id", "full_name", "group_name", "risk_index", "risk_level", "absence_rate", "avg_grade", "fail_streak"]]
                     .rename(columns={"full_name": "ФИО", "group_name": "Группа", "risk_index": "Индекс",
                                      "risk_level": "Уровень", "absence_rate": "Пропуски, %",
                                      "avg_grade": "Ср. балл", "fail_streak": "Серия «2»"}),
                     use_container_width=True, hide_index=True,
                     column_config={"Индекс": st.column_config.ProgressColumn(min_value=0, max_value=100, format="%d")})
        with st.expander("Удалить студента"):
            names = {f"{r['full_name']} ({r['group_name']})": r["id"] for r in rows}
            victim = st.selectbox("Студент", list(names))
            if st.button("Удалить", type="primary"):
                if api("DELETE", f"/students/{names[victim]}") is None:
                    st.success("Удалён")
                    st.rerun()

with tab2:
    with st.form("add_form", clear_on_submit=True):
        name = st.text_input("ФИО")
        email = st.text_input("E-mail")
        grp = st.selectbox("Группа", list(gmap))
        if st.form_submit_button("Сохранить"):
            res = api("POST", "/students", json={"full_name": name, "email": email, "group_id": gmap[grp]})
            if res:
                st.success(f"Студент {res['full_name']} добавлен (id={res['id']})")

with tab3:
    subjects = api("GET", "/subjects") or []
    with st.form("grade_form"):
        grp = st.selectbox("Группа ", list(gmap))
        studs = api("GET", "/students", params={"group_id": gmap[grp], "sort": "name"}) or []
        sid = st.selectbox("Студент", [s["id"] for s in studs], format_func=lambda i: next(s["full_name"] for s in studs if s["id"] == i))
        subj = st.selectbox("Дисциплина", [s["id"] for s in subjects], format_func=lambda i: next(s["name"] for s in subjects if s["id"] == i))
        val = st.radio("Оценка", [5, 4, 3, 2], horizontal=True)
        if st.form_submit_button("Выставить"):
            res = api("POST", "/grades", json={"student_id": sid, "subject_id": subj, "value": val})
            if res and res["recalc"]["new_alerts"]:
                st.warning("Сработало правило! Уведомления отправлены куратору и студенту.")
            elif res:
                st.success("Оценка сохранена, индекс риска пересчитан")

with tab4:
    alerts = api("GET", "/alerts") or []
    if alerts:
        adf = pd.DataFrame(alerts)[["triggered_at", "student", "group", "rule_title", "details", "risk_index", "status"]]
        st.dataframe(adf, use_container_width=True, hide_index=True)
