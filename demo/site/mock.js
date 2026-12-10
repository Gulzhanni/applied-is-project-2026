/* Демо-версия для GitHub Pages: перехватывает запросы к /api и отвечает из data.json.
   Данные — срез настоящего API (seed.py). Изменения живут в памяти вкладки (localStorage),
   формула индекса риска и правила П1/П2 перенесены из app/services/risk.py. */
"use strict";
(() => {
  // в песочнице (iframe) localStorage может быть недоступен — подменяем хранилищем в памяти
  try { const k = "__t"; window.localStorage.setItem(k, "1"); window.localStorage.removeItem(k); } catch (_) {
    const mem = {};
    const shim = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; }, clear: () => { for (const k in mem) delete mem[k]; } };
    try { Object.defineProperty(window, "localStorage", { value: shim, configurable: true }); } catch (_) { /* нет доступа */ }
  }
  const realFetch = window.fetch.bind(window);
  const KEY = "ews_demo_state_v2";
  const USERS = {
    admin: { pw: "Admin2026!", user: { id: 1, username: "admin", full_name: "Администратор системы", role: "admin", is_active: true } },
    tutor: { pw: "Tutor2026!", user: { id: 2, username: "tutor", full_name: "Тьютор кафедры ИС", role: "tutor", is_active: true } },
    curator: { pw: "Curator2026!", user: { id: 3, username: "curator", full_name: "Ахметова Гульнара Сериковна", role: "curator", is_active: true } },
  };
  const RULE_TITLES = { ABSENCE_30: "Пропущено более 30% занятий", FAIL_STREAK_3: "Три двойки подряд" };
  let db = null;
  const ready = (async () => {
    const saved = localStorage.getItem(KEY);
    db = saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(window.DEMO_DATA)); // data.js — работает и с file://
    db.tokens = db.tokens || {};
  })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (_) { /* квота */ } };
  window.resetDemo = () => { localStorage.removeItem(KEY); localStorage.removeItem("token"); location.reload(); };

  const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const err = (status, detail) => json(status, { detail });
  const nowIso = () => new Date().toISOString().slice(0, 19);
  const nextId = (arr) => arr.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;
  const cfg = () => Object.fromEntries(db.settings.map((s) => [s.key, s.value]));
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

  // ---------- модуль аналитики (порт evaluate/collect_metrics) ----------
  function metrics(card, c) {
    let st = card.attendance.map((a) => a.status);
    if (!c.count_excused) st = st.filter((s) => s !== "excused");
    const held = st.length, missed = st.filter((s) => s === "absent" || s === "excused").length;
    const grades = [...card.grades].sort((a, b) => (a.graded_at < b.graded_at ? -1 : a.graded_at > b.graded_at ? 1 : a.id - b.id)).map((g) => g.value);
    const avg = grades.length ? Math.round((grades.reduce((s, v) => s + v, 0) / grades.length) * 100) / 100 : null;
    let streak = 0; for (let i = grades.length - 1; i >= 0 && grades[i] === 2; i--) streak++;
    return { held, missed, rate: held ? Math.round((missed / held) * 1e4) / 1e4 : 0, avg, streak };
  }
  function evaluate(m, c) {
    const k_att = clamp(m.rate / c.absence_threshold), k_ser = clamp(m.streak / c.fail_streak_threshold);
    const k_avg = m.avg == null ? 0 : clamp((5 - m.avg) / 3);
    const base = clamp(Math.round(100 * (c.w_attendance * k_att + c.w_streak * k_ser + c.w_average * k_avg)), 0, 100);
    const rules = {};
    if (m.held >= c.min_lessons && m.rate > c.absence_threshold) rules.ABSENCE_30 = `пропущено ${m.missed} из ${m.held} занятий (${Math.round(m.rate * 100)}%)`;
    if (m.streak >= c.fail_streak_threshold) rules.FAIL_STREAK_3 = `последние ${m.streak} оценки подряд — «2»`;
    const has = Object.keys(rules).length > 0;
    const r = has ? Math.max(base, c.level_high) : base;
    const level = has ? "critical" : r >= c.level_high ? "high" : r >= c.level_medium ? "medium" : "low";
    const r3 = (x) => Math.round(x * 1000) / 1000;
    return { k_att: r3(k_att), k_ser: r3(k_ser), k_avg: r3(k_avg), base, r, level, rules };
  }
  function recalc(ids) {
    const c = cfg(); const res = { calculated_at: nowIso(), students: 0, levels: { critical: 0, high: 0, medium: 0, low: 0 }, new_alerts: 0, notifications_sent: 0 };
    for (const s of db.students) {
      if (s.status !== "active") continue;
      const card = db.cards[s.id]; if (!card) continue;
      if (ids && !ids.includes(s.id)) { if (s.risk_level) res.levels[s.risk_level]++; continue; }
      const m = metrics(card, c), e = evaluate(m, c);
      Object.assign(s, { risk_index: e.r, risk_level: e.level, absence_rate: m.rate, avg_grade: m.avg, fail_streak: m.streak });
      card.student = { ...s };
      card.explain = { lessons_held: m.held, absences: m.missed, absence_rate: m.rate, avg_grade: m.avg, fail_streak: m.streak, k_att: e.k_att, k_ser: e.k_ser, k_avg: e.k_avg,
        contrib_att: Math.round(1000 * c.w_attendance * e.k_att) / 10, contrib_ser: Math.round(1000 * c.w_streak * e.k_ser) / 10, contrib_avg: Math.round(1000 * c.w_average * e.k_avg) / 10,
        base_index: e.base, risk_index: e.r, risk_level: e.level, rules: Object.entries(e.rules).map(([code, details]) => ({ code, title: RULE_TITLES[code], details })) };
      card.history.push({ calc_at: res.calculated_at, risk_index: e.r, risk_level: e.level });
      res.students++; res.levels[e.level]++;
      for (const code of Object.keys(RULE_TITLES)) {
        const open = db.alerts.find((a) => a.student_id === s.id && a.rule_code === code && !a.cleared_at);
        if (e.rules[code] && !open) {                     // новый эпизод -> оповещение + 2 письма
          const a = { id: nextId(db.alerts), rule_code: code, student_id: s.id, details: e.rules[code], status: "new", cleared_at: null, triggered_at: res.calculated_at,
            risk_index: e.r, action_note: null, student: s.full_name, group: s.group_name, rule_title: RULE_TITLES[code], notifications: 2 };
          db.alerts.unshift(a); card.alerts.unshift(a); res.new_alerts++; notify(a, s, card, e.r); res.notifications_sent += 2;
        } else if (!e.rules[code] && open) open.cleared_at = res.calculated_at; // условие ушло — правило снова «взведено»
      }
    }
    db.last_calc = res.calculated_at; save(); return res;
  }
  function notify(a, s, card, r) {
    const cur = card.curator || { full_name: "куратор", email: "" };
    const subject = `Раннее оповещение: ${RULE_TITLES[a.rule_code].toLowerCase()} — ${s.full_name}`;
    const base = { channel: "email", attempts: 1, sent_at: a.triggered_at, created_at: a.triggered_at, alert_id: a.id, subject, status: "sent" };
    db.notifications.unshift({ ...base, id: nextId(db.notifications), recipient_role: "curator", recipient_name: cur.full_name, recipient_email: cur.email,
      body: `Уважаемый(ая) ${cur.full_name}!\nУ студента группы ${s.group_name} ${s.full_name}: ${a.details}.\nИндекс риска отчисления: ${r} из 100.\nРекомендуем провести беседу и отметить принятые меры в АРМ Тьютора.` });
    db.notifications.unshift({ ...base, id: nextId(db.notifications), recipient_role: "student", recipient_name: s.full_name, recipient_email: s.email,
      body: `${s.full_name}, здравствуйте!\nСистема раннего оповещения зафиксировала: ${a.details}.\nВаш индекс риска отчисления: ${r} из 100.\nПожалуйста, свяжитесь с куратором ${cur.full_name} (${cur.email}), чтобы составить план ликвидации задолженностей.` });
  }
  function dashboard() {
    const d = db.dashboard; const levels = { critical: 0, high: 0, medium: 0, low: 0 }; const by = {};
    const act = db.students.filter((s) => s.status === "active");
    for (const s of act) { if (!s.risk_level) continue; levels[s.risk_level]++; const g = (by[s.group_name] ||= { critical: 0, high: 0, medium: 0, low: 0, sum: 0, n: 0 }); g[s.risk_level]++; g.sum += s.risk_index; g.n++; }
    const groups = Object.keys(by).sort().map((k) => ({ group: k, critical: by[k].critical, high: by[k].high, medium: by[k].medium, low: by[k].low, avg_risk: Math.round((by[k].sum / by[k].n) * 10) / 10 }));
    const rules = {}; db.alerts.filter((a) => !a.cleared_at).forEach((a) => { rules[a.rule_code] = (rules[a.rule_code] || 0) + 1; });
    return { ...d, students: act.length, levels, groups, open_alerts: db.alerts.filter((a) => a.status !== "closed").length, new_alerts: db.alerts.filter((a) => a.status === "new").length,
      notifications_sent: db.notifications.filter((n) => n.status === "sent").length, last_calc: db.last_calc || d.last_calc, active_rules: rules };
  }

  // ---------- маршруты ----------
  const ROLE_OK = { EDITORS: ["admin", "tutor"], ADMIN: ["admin"], WORKERS: ["admin", "tutor", "curator"] };
  async function handle(method, path, q, body, token) {
    if (path === "/api/health") return json(200, { status: "ok", service: "ews-tutor (demo)" });
    if (path === "/api/auth/login" && method === "POST") {
      const u = USERS[(body.username || "").trim()];
      if (!body.password) return err(422, [{ loc: ["body", "password"], msg: "String should have at least 1 character" }]);
      if (!u || u.pw !== body.password) return err(401, "Неверный логин или пароль");
      const t = Math.random().toString(36).slice(2) + Date.now().toString(36); db.tokens[t] = u.user.username; save();
      return json(200, { access_token: t, token_type: "bearer", user: u.user });
    }
    const me = USERS[db.tokens[token]]?.user;
    if (!me) return err(401, "Требуется вход в систему");
    const need = (lvl) => (ROLE_OK[lvl].includes(me.role) ? null : err(403, "Недостаточно прав для этого действия"));
    let m, x;
    if (path === "/api/auth/logout") { delete db.tokens[token]; save(); return json(204); }
    if (path === "/api/auth/me") return json(200, me);
    if (path === "/api/risk/dashboard") return json(200, dashboard());
    if (path === "/api/risk/recalculate") return need("EDITORS") || json(200, recalc());
    if (path === "/api/students" && method === "GET") {
      let rows = db.students.slice();
      const s = (q.get("search") || "").toLowerCase();
      if (s) rows = rows.filter((r) => r.full_name.toLowerCase().includes(s) || r.email.toLowerCase().includes(s));
      if (q.get("group_id")) rows = rows.filter((r) => r.group_id === +q.get("group_id"));
      if (q.get("status")) rows = rows.filter((r) => r.status === q.get("status"));
      if (q.get("risk_level")) rows = rows.filter((r) => r.risk_level === q.get("risk_level"));
      if (q.get("min_risk")) rows = rows.filter((r) => (r.risk_index ?? -1) >= +q.get("min_risk"));
      if (q.get("max_risk")) rows = rows.filter((r) => (r.risk_index ?? 999) <= +q.get("max_risk"));
      const sort = q.get("sort") || "risk";
      rows.sort(sort === "name" ? (a, b) => a.full_name.localeCompare(b.full_name, "ru") : sort === "group" ? (a, b) => a.group_name.localeCompare(b.group_name) || a.full_name.localeCompare(b.full_name, "ru") : (a, b) => (b.risk_index ?? -1) - (a.risk_index ?? -1));
      const off = +(q.get("offset") || 0); return json(200, rows.slice(off, off + +(q.get("limit") || 200)));
    }
    if (path === "/api/students" && method === "POST") {
      if ((x = need("EDITORS"))) return x;
      if (!body.full_name || !body.email || !body.group_id) return err(422, [{ loc: ["body", "full_name"], msg: "Field required" }]);
      if (db.students.some((r) => r.email === body.email)) return err(409, "Студент с таким e-mail уже есть");
      const g = db.groups.find((r) => r.id === +body.group_id); if (!g) return err(404, `Группа с id=${body.group_id} не найдена`);
      const st = { id: nextId(db.students), full_name: body.full_name, email: body.email, group_id: g.id, group_name: g.name, status: body.status || "active", risk_index: null, risk_level: null, absence_rate: null, avg_grade: null, fail_streak: null };
      db.students.push(st); g.students++;
      db.cards[st.id] = { student: { ...st }, curator: db.cards[db.students.find((r) => r.group_id === g.id && r.id !== st.id)?.id]?.curator || null, explain: null, grades: [], attendance: [], attendance_by_subject: [], history: [], alerts: [] };
      save(); return json(201, st);
    }
    if ((m = path.match(/^\/api\/students\/(\d+)$/))) {
      const st = db.students.find((r) => r.id === +m[1]); if (!st) return err(404, "Студент не найден");
      if (method === "GET") return json(200, db.cards[st.id]);
      if (method === "DELETE") { if ((x = need("ADMIN"))) return x; db.students = db.students.filter((r) => r !== st); delete db.cards[st.id]; db.alerts = db.alerts.filter((a) => a.student_id !== st.id); save(); return json(204); }
      if ((x = need("EDITORS"))) return x;
      if (body.email && db.students.some((r) => r.email === body.email && r !== st)) return err(409, "Студент с таким e-mail уже есть");
      Object.assign(st, body); if (body.group_id) st.group_name = db.groups.find((g) => g.id === +body.group_id)?.name || st.group_name;
      db.cards[st.id].student = { ...st }; save(); return json(200, st);
    }
    if (path === "/api/reports/risk.csv") {
      const rows = db.students.filter((s) => !q.get("group_id") || s.group_id === +q.get("group_id")).sort((a, b) => (b.risk_index ?? -1) - (a.risk_index ?? -1));
      const LT = { critical: "Критический", high: "Высокий", medium: "Средний", low: "Низкий" };
      const cell = (v) => { v = v == null ? "" : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
      const lines = ["ФИО;Группа;E-mail;Индекс риска;Уровень;Пропуски, %;Средний балл;Серия «2»", ...rows.map((s) => [s.full_name, s.group_name, s.email, s.risk_index, LT[s.risk_level] || "",
        s.absence_rate == null ? "" : Math.round(s.absence_rate * 100), s.avg_grade == null ? "" : String(s.avg_grade).replace(".", ","), s.fail_streak].map(cell).join(";"))];
      return new Response("\ufeff" + lines.join("\r\n"), { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } });
    }
    if (path === "/api/alerts") {
      let rows = db.alerts.slice();
      if (q.get("status")) rows = rows.filter((a) => a.status === q.get("status"));
      if (q.get("rule")) rows = rows.filter((a) => a.rule_code === q.get("rule"));
      if (q.get("group_id")) rows = rows.filter((a) => db.students.find((s) => s.id === a.student_id)?.group_id === +q.get("group_id"));
      if (q.get("only_open") === "true") rows = rows.filter((a) => !a.cleared_at);
      return json(200, rows);
    }
    if ((m = path.match(/^\/api\/alerts\/(\d+)$/))) {
      if ((x = need("WORKERS"))) return x;
      const a = db.alerts.find((r) => r.id === +m[1]); if (!a) return err(404, "Оповещение не найдено");
      if (body.status === "closed" && !(body.action_note || a.action_note)) return err(422, "Чтобы закрыть оповещение, опишите принятую меру");
      Object.assign(a, Object.fromEntries(Object.entries(body).filter(([, v]) => v != null && v !== ""))); save(); return json(200, a);
    }
    if (path === "/api/notifications") return json(200, db.notifications.filter((n) => !q.get("role") || n.recipient_role === q.get("role")).slice(0, +(q.get("limit") || 200)));
    if (path === "/api/curators") return json(200, db.curators);
    if (path === "/api/subjects") return json(200, db.subjects);
    if (path === "/api/groups" && method === "GET") return json(200, db.groups);
    if (path === "/api/groups" && method === "POST") {
      if ((x = need("ADMIN"))) return x;
      if (!body.name) return err(422, [{ loc: ["body", "name"], msg: "Field required" }]);
      const cur = db.curators.find((c) => c.id === +body.curator_id); if (!cur) return err(404, "Куратор не найден");
      const g = { id: nextId(db.groups), name: body.name, course: +body.course || 1, curator_id: cur.id, curator_name: cur.full_name, students: 0 };
      db.groups.push(g); save(); return json(201, g);
    }
    if (path === "/api/settings" && method === "GET") return json(200, db.settings);
    if (path === "/api/settings" && method === "PATCH") {
      if ((x = need("ADMIN"))) return x;
      const c = { ...cfg(), ...body };
      if (Math.abs(c.w_attendance + c.w_streak + c.w_average - 1) > 0.001) return err(422, "Сумма весов должна быть равна 1");
      if (c.level_medium >= c.level_high) return err(422, "Граница «Средний» должна быть меньше границы «Высокий»");
      db.settings.forEach((s) => { if (s.key in body) s.value = +body[s.key]; }); save(); return json(200, db.settings);
    }
    if (path === "/api/lessons" && method === "GET") return json(200, db.lessons.slice(0, +(q.get("limit") || 100)));
    if (path === "/api/lessons" && method === "POST") {
      if ((x = need("EDITORS"))) return x;
      const g = db.groups.find((r) => r.id === +body.group_id), subj = db.subjects.find((r) => r.id === +body.subject_id);
      if (!g || !subj) return err(404, "Группа или дисциплина не найдена");
      const members = db.students.filter((s) => s.group_id === g.id && s.status === "active");
      const marks = Object.fromEntries((body.marks || []).map((mk) => [mk.student_id, mk.status]));
      if (Object.keys(marks).some((id) => !members.some((s) => s.id === +id))) return err(422, "В отметках есть студент не из этой группы");
      const les = { id: nextId(db.lessons), date: body.lesson_date, kind: body.kind, subject: subj.name, group: g.name, group_id: g.id, marked: members.length, absent: 0 };
      for (const s of members) {
        const status = marks[s.id] || "present"; if (status === "absent") les.absent++;
        const card = db.cards[s.id]; card.attendance.push({ date: body.lesson_date, subject: subj.name, status });
        let bs = card.attendance_by_subject.find((r) => r.subject === subj.name); if (!bs) card.attendance_by_subject.push((bs = { subject: subj.name, held: 0, absent: 0, excused: 0 }));
        bs.held++; if (status === "absent") bs.absent++; if (status === "excused") bs.excused++;
      }
      db.lessons.unshift(les); return json(201, { lesson: les, recalc: recalc(members.map((s) => s.id)) });
    }
    if ((m = path.match(/^\/api\/lessons\/(\d+)$/)) && method === "DELETE") { if ((x = need("EDITORS"))) return x; db.lessons = db.lessons.filter((l) => l.id !== +m[1]); save(); return json(204); }
    if (path === "/api/grades" && method === "GET") return json(200, db.grades.filter((g) => !q.get("value") || g.value === +q.get("value")).slice(0, +(q.get("limit") || 100)));
    if (path === "/api/grades" && method === "POST") {
      if ((x = need("EDITORS"))) return x;
      const st = db.students.find((s) => s.id === +body.student_id), subj = db.subjects.find((s) => s.id === +body.subject_id);
      if (!st || !subj) return err(404, "Студент или дисциплина не найдены");
      if (!(body.value >= 2 && body.value <= 5)) return err(422, [{ loc: ["body", "value"], msg: "Оценка должна быть от 2 до 5" }]);
      const gr = { id: nextId(db.grades), student_id: st.id, student: st.full_name, subject: subj.name, subject_id: subj.id, value: +body.value, graded_at: nowIso(), comment: body.comment || null };
      db.grades.unshift(gr); db.cards[st.id].grades.unshift(gr);
      return json(201, { grade: gr, recalc: recalc([st.id]) });
    }
    if ((m = path.match(/^\/api\/grades\/(\d+)$/)) && method === "DELETE") {
      if ((x = need("EDITORS"))) return x;
      const gr = db.grades.find((g) => g.id === +m[1]); if (!gr) return err(404, "Оценка не найдена");
      db.grades = db.grades.filter((g) => g !== gr); const card = db.cards[gr.student_id]; if (card) card.grades = card.grades.filter((g) => g.id !== gr.id);
      recalc([gr.student_id]); return json(204);
    }
    if (path === "/api/users" && method === "POST") {
      if ((x = need("ADMIN"))) return x;
      const u = body || {};
      if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(u.username || "") || (u.full_name || "").trim().length < 3) return err(422, "Логин: 3–50 латинских букв/цифр, ФИО не короче 3 символов");
      const pw = String(u.password || ""), bad = [];
      if (pw.length < 8) bad.push("не короче 8 символов");
      if (!/[A-Za-zА-Яа-я]/.test(pw) || !/\d/.test(pw)) bad.push("должен содержать буквы и цифры");
      if (pw.toLowerCase().includes(u.username.toLowerCase())) bad.push("не должен содержать логин");
      if (bad.length) return err(422, "Слабый пароль: " + bad.join("; "));
      if (USERS[u.username]) return err(409, "Такой логин уже есть");
      const role = ["admin", "tutor", "curator"].includes(u.role) ? u.role : "curator";
      USERS[u.username] = { pw, user: { id: Object.keys(USERS).length + 1, username: u.username, full_name: u.full_name.trim(), role, is_active: true } };
      return json(201, USERS[u.username].user);
    }
    if (path === "/api/users") return need("ADMIN") || json(200, Object.values(USERS).map((u) => u.user));
    return err(404, "Не найдено (демо-версия)");
  }

  window.fetch = async (input, opts = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!url.pathname.startsWith("/api")) return realFetch(input, opts);
    await ready;
    let body = {};
    if (opts.body) { try { body = JSON.parse(opts.body); } catch (_) { return err(400, "Некорректный JSON в теле запроса"); } }
    const token = (opts.headers?.Authorization || "").replace(/^Bearer /, "");
    await new Promise((r) => setTimeout(r, 60)); // имитация сети
    return handle((opts.method || "GET").toUpperCase(), url.pathname, url.searchParams, body, token);
  };
})();
