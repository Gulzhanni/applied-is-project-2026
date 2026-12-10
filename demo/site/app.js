/* АРМ Тьютора — Система раннего оповещения. Клиентская часть (SPA без фреймворков). */
"use strict";

const API = "/api";
const LEVEL = {
  critical: { t: "Критический", c: "var(--critical)" },
  high: { t: "Высокий", c: "var(--high)" },
  medium: { t: "Средний", c: "var(--medium)" },
  low: { t: "Низкий", c: "var(--low)" },
};
const RULE = { ABSENCE_30: "Пропущено более 30% занятий", FAIL_STREAK_3: "Три двойки подряд" };
const ALERT_ST = { new: "Новое", in_progress: "В работе", closed: "Закрыто" };
const ATT = { present: "Был", late: "Опозд.", absent: "Н/б", excused: "Уваж." };
const KIND = { lecture: "Лекция", practice: "Практика", lab: "Лабораторная" };
const state = { groups: [], subjects: [], curators: [] };

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const fmtDate = (s) => (window.I18N ? I18N.fmt(s, "date") : s ? new Date(s).toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const fmtDT = (s) => (window.I18N ? I18N.fmt(s, "dt") : s ? new Date(s).toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const fmtDM = (s) => (window.I18N ? I18N.fmt(s, "dm") : new Date(s).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }));
const colorOf = (name) => { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 60% 48%)`; };
const initials = (n) => n.split(" ").slice(0, 2).map((p) => p[0]).join("");

const auth = { token: localStorage.getItem("token"), user: JSON.parse(localStorage.getItem("user") || "null") };
async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) };
  const res = await fetch(API + path, { ...opts, headers });
  if (res.status === 401 && !path.startsWith("/auth/login")) { showLogin(); throw new Error("401: требуется вход"); }
  if (res.status === 204) return null;
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    const d = data?.detail;
    const msg = Array.isArray(d) ? d.map((e) => `${e.loc?.slice(-1)[0]}: ${e.msg}`).join("; ") : d || res.statusText;
    throw new Error(`${res.status}: ${msg}`);
  }
  return data;
}

async function downloadCsv(groupId) {
  const res = await fetch(`${API}/reports/risk.csv${groupId ? `?group_id=${groupId}` : ""}`, { headers: { Authorization: `Bearer ${auth.token}` } });
  if (!res.ok) return toast("Не удалось выгрузить отчёт", "err");
  await saveFile(`risk_report_${new Date().toISOString().slice(0, 10)}.csv`, await res.blob());
}
/* сохранение файла: обычная загрузка браузера; внутри артефакта Claude (iframe-песочница) — через downloads */
let DOWNLOADS = null;
setTimeout(() => { try { window.claude?.use?.("downloads").then((d) => (DOWNLOADS = d)).catch(() => {}); } catch (_) { /* нет API */ } }, 0);
async function saveFile(filename, blob) {
  if (DOWNLOADS) {
    try { await DOWNLOADS.save({ filename, data: blob }); toast("Файл сохранён"); return; }
    catch (e) { if (e?.code === "declined") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

const ROLE = { admin: "Администратор", tutor: "Тьютор", curator: "Куратор" };
/* права в интерфейсе повторяют проверки сервера (app/security.py): ADMIN ⊃ EDITORS ⊃ WORKERS */
const can = {
  edit: () => ["admin", "tutor"].includes(auth.user?.role),   // журнал, оценки, студенты, пересчёт риска
  admin: () => auth.user?.role === "admin",                   // настройки, группы, пользователи, удаление
};
const myGroup = () => (auth.user?.role === "curator" ? state.groups.find((g) => g.curator_name === auth.user.full_name) : null);
function renderUser() {
  if (!auth.user) return;
  document.body.dataset.role = auth.user.role;
  $("#userName").textContent = auth.user.full_name;
  $("#userRole").textContent = ROLE[auth.user.role] || auth.user.role;
  $("#userAvatar").textContent = initials(auth.user.full_name);
}
function showLogin(msg = "") {
  auth.token = null; localStorage.removeItem("token");
  $("#loginErr").textContent = msg;
  $("#login").classList.add("open");
  setTimeout(() => $("#lUser").focus(), 50);
}
async function doLogin(e) {
  e.preventDefault();
  try {
    const r = await api("/auth/login", { method: "POST", body: JSON.stringify({ username: $("#lUser").value.trim(), password: $("#lPass").value }) });
    auth.token = r.access_token; auth.user = r.user;
    localStorage.setItem("token", r.access_token); localStorage.setItem("user", JSON.stringify(r.user));
    $("#login").classList.remove("open"); $("#lPass").value = "";
    renderUser(); await boot();
  } catch (err) { $("#loginErr").textContent = err.message.replace(/^\d+: /, ""); }
}
async function logout() {
  try { await api("/auth/logout", { method: "POST" }); } catch (_) { /* токен уже недействителен */ }
  localStorage.removeItem("user"); auth.user = null; showLogin();
}

function toast(msg, kind = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), 4200);
}

const badge = (lvl) => (lvl ? `<span class="badge b-${lvl}">${LEVEL[lvl].t}</span>` : `<span class="badge b-neutral">нет данных</span>`);
const riskbar = (r, lvl) => `<div class="riskbar"><div class="track"><div class="fill" style="width:${r ?? 0}%;background:${lvl ? LEVEL[lvl].c : "var(--line)"}"></div></div><b>${r ?? "—"}</b></div>`;
const person = (name, sub = "") => `<div class="name-cell"><div class="initials" style="background:${colorOf(name)}">${esc(initials(name))}</div><div><b>${esc(name)}</b>${sub ? `<div class="muted small">${esc(sub)}</div>` : ""}</div></div>`;
const groupOptions = (sel, all = "Все группы") => `<option value="">${all}</option>` + state.groups.map((g) => `<option value="${g.id}" ${+sel === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("");
const subjectOptions = () => state.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");

/* ---------------------------------------------------------------- SVG-графики */
function donut(levels) {
  const total = Object.values(levels).reduce((a, b) => a + b, 0) || 1;
  let a0 = -Math.PI / 2;
  const R = 54, r = 34, cx = 64, cy = 64;
  const arcs = ["critical", "high", "medium", "low"].map((k) => {
    const v = levels[k] || 0;
    if (!v) return "";
    const a1 = a0 + (v / total) * Math.PI * 2 - 0.0001;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang, rad) => `${cx + rad * Math.cos(ang)} ${cy + rad * Math.sin(ang)}`;
    const d = `M${p(a0, R)} A${R} ${R} 0 ${big} 1 ${p(a1, R)} L${p(a1, r)} A${r} ${r} 0 ${big} 0 ${p(a0, r)}Z`;
    a0 = a1 + 0.0001;
    return `<path d="${d}" fill="${LEVEL[k].c}"><title>${LEVEL[k].t}: ${v}</title></path>`;
  }).join("");
  return `<svg viewBox="0 0 128 128" width="150">${arcs}<text x="64" y="66" text-anchor="middle" style="font-size:26px;font-weight:800;fill:var(--text)">${total}</text><text x="64" y="82" text-anchor="middle" style="font-size:9px">студентов</text></svg>`;
}

function stackedBars(groups) {
  const W = 520, H = 220, pad = 34, bw = Math.min(70, (W - pad * 2) / Math.max(groups.length, 1) - 30);
  const max = Math.ceil(Math.max(1, ...groups.map((g) => g.critical + g.high + g.medium + g.low)) / 4) * 4;
  const step = (W - pad * 2) / Math.max(groups.length, 1);
  let out = "";
  for (let i = 0; i <= 4; i++) {
    const y = H - pad - ((H - pad * 2) * i) / 4;
    out += `<line x1="${pad}" x2="${W - 10}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${pad - 8}" y="${y + 4}" text-anchor="end">${Math.round((max * i) / 4)}</text>`;
  }
  groups.forEach((g, i) => {
    const x = pad + step * i + (step - bw) / 2;
    let y = H - pad;
    ["low", "medium", "high", "critical"].forEach((k) => {
      const h = ((H - pad * 2) * g[k]) / max;
      if (h > 0) out += `<rect x="${x}" y="${y - h}" width="${bw}" height="${h}" rx="3" fill="${LEVEL[k].c}"><title>${g.group}: ${LEVEL[k].t} — ${g[k]}</title></rect>`;
      y -= h;
    });
    out += `<text x="${x + bw / 2}" y="${H - pad + 16}" text-anchor="middle" style="font-weight:600;fill:var(--text)">${esc(g.group)}</text><text x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">ср. ${g.avg_risk}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}">${out}</svg>`;
}

function lineChart(points, key, opts = {}) {
  const W = opts.w || 560, H = opts.h || 220, pl = 34, pr = 12, pt = 14, pb = 30;
  if (!points.length) return `<div class="empty">Нет данных — нажмите «Пересчитать риск»</div>`;
  const max = opts.max ?? Math.max(10, ...points.map((p) => p[key]));
  const X = (i) => pl + (points.length === 1 ? (W - pl - pr) / 2 : ((W - pl - pr) * i) / (points.length - 1));
  const Y = (v) => H - pb - ((H - pt - pb) * v) / max;
  let out = "";
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4;
    out += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
  }
  (opts.bands || []).forEach((b) => { out += `<line x1="${pl}" x2="${W - pr}" y1="${Y(b.v)}" y2="${Y(b.v)}" stroke="${b.c}" stroke-dasharray="4 4"/><text x="${W - pr}" y="${Y(b.v) - 4}" text-anchor="end" style="fill:${b.c}">${b.t}</text>`; });
  const path = points.map((p, i) => `${i ? "L" : "M"}${X(i)} ${Y(p[key])}`).join(" ");
  const area = `${path} L${X(points.length - 1)} ${H - pb} L${X(0)} ${H - pb}Z`;
  out += `<defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6366f1" stop-opacity=".35"/><stop offset="1" stop-color="#6366f1" stop-opacity="0"/></linearGradient></defs>`;
  out += `<path d="${area}" fill="url(#ga)"/><path d="${path}" fill="none" stroke="#6366f1" stroke-width="2.5" stroke-linejoin="round"/>`;
  const every = Math.ceil(points.length / 7);
  points.forEach((p, i) => {
    out += `<circle cx="${X(i)}" cy="${Y(p[key])}" r="3.5" fill="#6366f1"><title>${p.label}: ${p[key]}</title></circle>`;
    if (i % every === 0 || i === points.length - 1) out += `<text x="${X(i)}" y="${H - 10}" text-anchor="middle">${esc(p.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}">${out}</svg>`;
}

function gauge(value, lvl) {
  const a = Math.PI * (1 - (value ?? 0) / 100);
  const x = 60 + 46 * Math.cos(a), y = 62 - 46 * Math.sin(a);
  return `<svg class="gauge" viewBox="0 0 120 74"><path d="M14 62 A46 46 0 0 1 106 62" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="12" stroke-linecap="round"/>
    <path d="M14 62 A46 46 0 0 1 ${x} ${y}" fill="none" stroke="${lvl ? LEVEL[lvl].c : "#94a3b8"}" stroke-width="12" stroke-linecap="round"/>
    <text x="60" y="60" text-anchor="middle" style="font-size:24px;font-weight:800;fill:#fff">${value ?? "—"}</text></svg>`;
}

/* ---------------------------------------------------------------- баннер роли */
function roleBanner() {
  const r = auth.user?.role;
  const g = myGroup();
  const B = {
    admin: ["⚙", "Режим администратора", "Доступно всё: настройки правил П1/П2 и весов формулы, пользователи системы, создание групп, удаление студентов.",
      [["#settings", "Настройки модуля"], ["#users", "Пользователи"], ["#groups", "Группы и кураторы"]]],
    tutor: ["✎", "Режим тьютора", "Ведение журнала посещаемости и оценок, добавление и редактирование студентов, пересчёт риска, работа с оповещениями. Настройки модуля и удаление студентов — только у администратора.",
      [["#journal", "Журнал"], ["#students", "Студенты"], ["#alerts", "Оповещения"]]],
    curator: ["◎", "Режим куратора", "Просмотр индекса риска и работа с оповещениями. Журнал, студенты и настройки доступны только для чтения.",
      [["#alerts", "Оповещения"], ["#notifications", "Уведомления"]]],
  }[r];
  if (!B) return "";
  const links = B[3].map(([h, t]) => `<a class="btn btn-sm" href="${h}">${t}</a>`).join("");
  const grp = g ? `<a class="btn btn-sm" href="#students?group_id=${g.id}">Моя группа: ${esc(g.name)}</a>` : "";
  return `<div class="role-banner rb-${r}"><div class="rb-ico">${B[0]}</div><div class="rb-text"><b>${B[1]}</b><div class="small">${B[2]}</div></div><div class="rb-links">${grp}${links}</div></div>`;
}
const lockNote = (text) => `<div class="lock-note">🔒 ${text}</div>`;

/* ---------------------------------------------------------------- страницы */
const pages = {
  async dashboard(v) {
    const d = await api("/risk/dashboard");
    const top = (await api("/students?sort=risk&limit=8")).filter((s) => s.risk_level);
    const trend = d.trend.map((t) => ({ ...t, label: fmtDM(t.date) }));
    $("#pageSub").textContent = `Последний расчёт: ${fmtDT(d.last_calc)}`;
    v.innerHTML = `${roleBanner()}
      <div class="kpis">
        <div class="card kpi"><div class="label">Студентов</div><div class="value">${d.students}</div><div class="hint">${state.groups.length} группы под наблюдением</div></div>
        <div class="card kpi k-critical"><div class="label">Критический риск</div><div class="value">${d.levels.critical}</div><div class="hint">сработало правило П1 или П2</div></div>
        <div class="card kpi k-high"><div class="label">Высокий / средний</div><div class="value">${d.levels.high} / ${d.levels.medium}</div><div class="hint">зона внимания тьютора</div></div>
        <div class="card kpi k-info"><div class="label">Открытые оповещения</div><div class="value">${d.open_alerts}</div><div class="hint">из них новых: ${d.new_alerts}</div></div>
        <div class="card kpi k-ok"><div class="label">Уведомлений отправлено</div><div class="value">${d.notifications_sent}</div><div class="hint">кураторам и студентам</div></div>
      </div>
      <div class="grid cols-2">
        <div class="card chart"><div class="card-head"><h2>Динамика среднего индекса риска</h2><span class="muted small">по датам расчёта</span></div>
          ${lineChart(trend, "avg_risk", { max: 100, bands: [{ v: 70, t: "высокий", c: "var(--high)" }, { v: 40, t: "средний", c: "var(--medium)" }] })}</div>
        <div class="card"><div class="card-head"><h2>Распределение по уровням</h2></div>
          <div class="donut-wrap">${donut(d.levels)}<div class="legend">${Object.keys(LEVEL).map((k) => `<span><i style="background:${LEVEL[k].c}"></i>${LEVEL[k].t}: <b>${d.levels[k]}</b></span>`).join("")}</div></div>
          <h3 style="margin-top:16px">Активные правила</h3>
          <div class="grid" style="gap:8px">${Object.entries(RULE).map(([k, t]) => `<div class="rule-chip" style="justify-content:space-between"><span>${k === "ABSENCE_30" ? "П1" : "П2"} · ${t}</span><b>${d.active_rules[k] || 0}</b></div>`).join("")}</div>
        </div>
      </div>
      <div class="grid cols-2">
        <div class="card chart"><div class="card-head"><h2>Риск по группам</h2><div class="legend">${Object.keys(LEVEL).map((k) => `<span><i style="background:${LEVEL[k].c}"></i>${LEVEL[k].t}</span>`).join("")}</div></div>${stackedBars(d.groups)}</div>
        <div class="card"><div class="card-head"><h2>Топ риска</h2><a href="#students">все студенты →</a></div>
          <div class="top-list">${top.map((s) => `<div class="top-item" data-student="${s.id}"><div class="initials" style="background:${colorOf(s.full_name)}">${esc(initials(s.full_name))}</div>
            <div class="meta"><div><b>${esc(s.full_name)}</b></div><div class="muted small">${esc(s.group_name)} · пропуски ${pct(s.absence_rate)} · ср. балл ${s.avg_grade ?? "—"}</div></div>${badge(s.risk_level)}<b style="width:28px;text-align:right">${s.risk_index}</b></div>`).join("") || `<div class="empty">Нет данных</div>`}</div>
        </div>
      </div>`;
  },

  async students(v) {
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    if (!params.has("group_id") && myGroup()) params.set("group_id", myGroup().id);
    v.innerHTML = `${can.edit() ? "" : lockNote("Куратор просматривает список. Добавлять, изменять и удалять студентов могут тьютор и администратор.")}
      <div class="card">
        <div class="toolbar">
          <input id="fSearch" placeholder="ФИО или e-mail…" value="${esc(params.get("search") || "")}" style="min-width:220px">
          <select id="fGroup">${groupOptions(params.get("group_id"))}</select>
          <select id="fLevel"><option value="">Любой уровень</option>${Object.entries(LEVEL).map(([k, l]) => `<option value="${k}">${l.t}</option>`).join("")}</select>
          <select id="fSort"><option value="risk">Сортировка: риск</option><option value="name">по ФИО</option><option value="group">по группе</option></select>
          <span class="spacer"></span>
          <button class="btn" id="btnCsv">⇩ Excel (CSV)</button>
          <button class="btn btn-primary" id="btnAdd" data-need="edit">＋ Добавить студента</button>
        </div>
      </div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Студент</th><th>Группа</th><th>Индекс риска</th><th>Уровень</th><th>Пропуски</th><th>Ср. балл</th><th>Серия «2»</th><th></th></tr></thead>
        <tbody id="tbody"><tr><td colspan="8"><div class="skeleton"></div></td></tr></tbody></table></div>
        <div class="muted small" id="count" style="margin-top:10px"></div></div>`;
    const load = async () => {
      const q = new URLSearchParams();
      if ($("#fSearch").value) q.set("search", $("#fSearch").value);
      if ($("#fGroup").value) q.set("group_id", $("#fGroup").value);
      if ($("#fLevel").value) q.set("risk_level", $("#fLevel").value);
      q.set("sort", $("#fSort").value);
      const rows = await api(`/students?${q}`);
      $("#tbody").innerHTML = rows.map((s) => `<tr class="clickable" data-student="${s.id}">
          <td>${person(s.full_name, s.email)}</td><td>${esc(s.group_name)}</td><td>${riskbar(s.risk_index, s.risk_level)}</td>
          <td>${badge(s.risk_level)}</td><td>${pct(s.absence_rate)}</td><td>${s.avg_grade ?? "—"}</td><td>${s.fail_streak ?? "—"}</td>
          <td style="white-space:nowrap"><button class="btn btn-sm" data-edit="${s.id}" data-need="edit" title="Редактировать студента">✎</button> <button class="btn btn-sm btn-danger" data-del="${s.id}" data-name="${esc(s.full_name)}" data-need="admin" title="Удалить студента">✕</button></td></tr>`).join("")
        || `<tr><td colspan="8" class="empty">Ничего не найдено</td></tr>`;
      $("#count").textContent = `Найдено: ${rows.length}`;
    };
    let t;
    $("#fSearch").addEventListener("input", () => { clearTimeout(t); t = setTimeout(load, 250); });
    ["#fGroup", "#fLevel", "#fSort"].forEach((s) => $(s).addEventListener("change", load));
    $("#btnAdd").onclick = () => studentForm(null, load);
    $("#btnCsv").onclick = () => downloadCsv($("#fGroup").value);
    $("#tbody").addEventListener("click", async (e) => {
      const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
      if (ed) { e.stopPropagation(); const s = (await api(`/students/${ed.dataset.edit}`)).student; return studentForm(s, load); }
      if (del) {
        e.stopPropagation();
        return confirmModal(`Удалить студента <b>${del.dataset.name}</b>? Будут удалены его оценки, посещаемость и история риска.`, async () => {
          await api(`/students/${del.dataset.del}`, { method: "DELETE" });
          toast("Студент удалён"); load();
        });
      }
    });
    await load();
  },

  async alerts(v) {
    v.innerHTML = `<div class="card"><div class="toolbar">
        <div class="tabs" id="stTabs"><button data-s="" class="on">Все</button><button data-s="new">Новые</button><button data-s="in_progress">В работе</button><button data-s="closed">Закрытые</button></div>
        <select id="fRule"><option value="">Все правила</option><option value="ABSENCE_30">П1 · пропуски &gt; 30%</option><option value="FAIL_STREAK_3">П2 · три двойки подряд</option></select>
        <select id="fGroup">${groupOptions("")}</select>
        <label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" id="fOpen"> только актуальные</label>
      </div></div><div class="alerts-list" id="list"></div>`;
    let st = "";
    const load = async () => {
      const q = new URLSearchParams();
      if (st) q.set("status", st);
      if ($("#fRule").value) q.set("rule", $("#fRule").value);
      if ($("#fGroup").value) q.set("group_id", $("#fGroup").value);
      if ($("#fOpen").checked) q.set("only_open", "true");
      const rows = await api(`/alerts?${q}`);
      $("#list").innerHTML = rows.map((a) => `<div class="alert-card ${a.status}">
        <div class="alert-top"><span class="badge b-${a.status}">${ALERT_ST[a.status]}</span><b>${a.rule_code === "ABSENCE_30" ? "П1" : "П2"} · ${esc(a.rule_title)}</b>
          ${a.cleared_at ? `<span class="badge b-neutral">условие снято ${fmtDate(a.cleared_at)}</span>` : ""}<span class="when muted small">${fmtDT(a.triggered_at)}</span></div>
        <div>${person(a.student, a.group)}</div>
        <div>Причина: ${esc(a.details)}. Индекс риска на момент срабатывания: <b>${a.risk_index}</b>. Уведомлений: ${a.notifications}.</div>
        ${a.action_note ? `<div class="muted">Принятая мера: ${esc(a.action_note)}</div>` : ""}
        <div class="toolbar">${a.status === "new" ? `<button class="btn btn-sm" data-take="${a.id}">Взять в работу</button>` : ""}
          ${a.status !== "closed" ? `<button class="btn btn-sm btn-primary" data-close="${a.id}">Закрыть с мерой</button>` : ""}
          <button class="btn btn-sm" data-student="${a.student_id}">Карточка студента</button></div></div>`).join("") || `<div class="card empty">Оповещений нет</div>`;
    };
    $("#stTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $$("#stTabs button").forEach((x) => x.classList.toggle("on", x === b)); st = b.dataset.s; load(); };
    ["#fRule", "#fGroup", "#fOpen"].forEach((s) => $(s).addEventListener("change", load));
    $("#list").addEventListener("click", async (e) => {
      const take = e.target.closest("[data-take]"), close = e.target.closest("[data-close]");
      if (take) { await api(`/alerts/${take.dataset.take}`, { method: "PATCH", body: JSON.stringify({ status: "in_progress" }) }); toast("Оповещение взято в работу"); load(); refreshBadge(); }
      if (close) openModal(`<h2>Закрыть оповещение</h2><label>Принятая мера<textarea id="note" rows="4" placeholder="Например: проведена беседа, составлен график отработок"></textarea></label>`, async () => {
        await api(`/alerts/${close.dataset.close}`, { method: "PATCH", body: JSON.stringify({ status: "closed", action_note: $("#note").value }) });
        toast("Оповещение закрыто"); load(); refreshBadge();
      }, "Закрыть");
    });
    await load();
  },

  async journal(v) {
    v.innerHTML = `<div class="tabs" id="jTabs"><button class="on" data-t="att">Посещаемость</button><button data-t="grades">Оценки</button></div><div id="jBody" class="grid"></div>`;
    const tabs = { att: journalAttendance, grades: journalGrades };
    $("#jTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $$("#jTabs button").forEach((x) => x.classList.toggle("on", x === b)); tabs[b.dataset.t]($("#jBody")); };
    await journalAttendance($("#jBody"));
  },

  async notifications(v) {
    const rows = await api("/notifications?limit=300");
    v.innerHTML = `<div class="card"><div class="toolbar"><div class="tabs" id="nTabs"><button class="on" data-r="">Все (${rows.length})</button><button data-r="curator">Кураторам</button><button data-r="student">Студентам</button></div>
      <span class="spacer"></span><span class="muted small">Письма формируются автоматически при срабатывании правила (по одному на эпизод)</span></div></div>
      <div class="card mail"><div class="mail-list" id="mList"></div><div class="mail-view" id="mView"><div class="empty">Выберите письмо</div></div></div>`;
    let role = "";
    const render = () => {
      const list = rows.filter((n) => !role || n.recipient_role === role);
      $("#mList").innerHTML = list.map((n) => `<div class="mail-item" data-id="${n.id}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(n.recipient_name)}</b><span class="muted small">${fmtDT(n.created_at)}</span></div>
        <div class="small no-i18n">${esc(n.subject)}</div><div class="muted small">${n.recipient_role === "curator" ? "куратор" : "студент"} · ${esc(n.recipient_email)} · <span style="color:${n.status === "sent" ? "var(--low)" : "var(--critical)"}">${n.status}</span></div></div>`).join("") || `<div class="empty">Писем нет</div>`;
    };
    $("#nTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $$("#nTabs button").forEach((x) => x.classList.toggle("on", x === b)); role = b.dataset.r; render(); };
    $("#mList").onclick = (e) => {
      const it = e.target.closest(".mail-item"); if (!it) return;
      $$(".mail-item").forEach((x) => x.classList.toggle("active", x === it));
      const n = rows.find((x) => x.id === +it.dataset.id);
      $("#mView").innerHTML = `<div class="muted small">Кому: ${esc(n.recipient_name)} &lt;${esc(n.recipient_email)}&gt; · канал: ${n.channel} · отправлено: ${fmtDT(n.sent_at)}</div><h2 class="no-i18n" style="margin-top:10px">${esc(n.subject)}</h2><div class="no-i18n">${esc(n.body)}</div>`;
    };
    render();
    $(".mail-item")?.click();
  },

  async groups(v) {
    const [groups, curators] = [await api("/groups"), await api("/curators")];
    const dash = await api("/risk/dashboard");
    v.innerHTML = `<div class="grid cols-3">${groups.map((g) => { const r = dash.groups.find((x) => x.group === g.name) || {}; return `
      <div class="card"><div class="card-head"><h2>${esc(g.name)}</h2><span class="badge b-neutral">${g.course} курс</span></div>
        <div class="muted">Куратор: <b style="color:var(--text)">${esc(g.curator_name)}</b></div>
        <div style="display:flex;gap:16px;margin:12px 0"><div><div class="muted small">Студентов</div><b style="font-size:22px">${g.students}</b></div><div><div class="muted small">Средний риск</div><b style="font-size:22px">${r.avg_risk ?? "—"}</b></div><div><div class="muted small">Критич.</div><b style="font-size:22px;color:var(--critical)">${r.critical ?? 0}</b></div></div>
        <a class="btn btn-sm" href="#students?group_id=${g.id}">Открыть список →</a></div>`; }).join("")}</div>
      <div class="grid cols-2e">
        ${can.admin() ? "" : `<div class="card">${lockNote("Создавать группы может только администратор.")}</div>`}
        <div class="card" data-need="admin"><h2>Новая группа</h2><div class="form-grid"><label>Название<input id="gName" placeholder="ИС-25В"></label><label>Курс<input id="gCourse" type="number" min="1" max="6" value="1"></label>
          <label class="full">Куратор<select id="gCur">${curators.map((c) => `<option value="${c.id}">${esc(c.full_name)}</option>`).join("")}</select></label></div>
          <div class="modal-actions"><button class="btn btn-primary" id="gSave">Создать группу</button></div></div>
        <div class="card"><h2>Кураторы</h2><table><tbody>${curators.map((c) => `<tr><td>${person(c.full_name, c.email)}</td><td class="muted small">${esc(c.phone || "")}</td></tr>`).join("")}</tbody></table></div>
      </div>`;
    $("#gSave").onclick = async () => {
      try { await api("/groups", { method: "POST", body: JSON.stringify({ name: $("#gName").value, course: +$("#gCourse").value, curator_id: +$("#gCur").value }) });
        toast("Группа создана"); await loadRefs(); pages.groups(v);
      } catch (e) { toast(esc(e.message), "err"); }
    };
  },

  async settings(v) {
    const list = await api("/settings");
    const s = Object.fromEntries(list.map((x) => [x.key, x.value]));
    const slider = (k, label, min, max, step, fmt = (x) => x) => `<label>${label}<div class="range-row"><input type="range" id="s_${k}" min="${min}" max="${max}" step="${step}" value="${s[k]}"><b id="o_${k}">${fmt(s[k])}</b></div></label>`;
    v.innerHTML = `${can.admin() ? "" : lockNote("Настройки модуля меняет только администратор. Вы видите текущие значения.")}<div class="grid cols-2e">
      <div class="card"><h2>Правила срабатывания</h2><div class="grid" style="gap:14px">
        ${slider("absence_threshold", "П1: порог доли пропусков", 0.1, 0.6, 0.01, (x) => `${Math.round(x * 100)}%`)}
        ${slider("min_lessons", "П1: минимум проведённых занятий", 1, 20, 1)}
        ${slider("fail_streak_threshold", "П2: двоек подряд", 2, 6, 1)}
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="s_count_excused" ${s.count_excused ? "checked" : ""}> Считать уважительные пропуски</label>
      </div></div>
      <div class="card"><h2>Веса формулы и уровни</h2><div class="grid" style="gap:14px">
        ${slider("w_attendance", "Вес посещаемости", 0, 1, 0.05)}${slider("w_streak", "Вес серии двоек", 0, 1, 0.05)}${slider("w_average", "Вес среднего балла", 0, 1, 0.05)}
        <div class="muted small" id="wSum"></div>
        ${slider("level_medium", "Граница уровня «Средний»", 10, 90, 1)}${slider("level_high", "Граница уровня «Высокий»", 20, 100, 1)}
      </div></div></div>
      <div class="card"><h2>Формула индекса риска</h2><div class="formula" id="formula"></div>
        <div class="modal-actions" data-need="admin"><button class="btn" id="sReset">Вернуть по умолчанию</button><button class="btn btn-primary" id="sSave">Сохранить и пересчитать</button></div></div>`;
    const keys = ["absence_threshold", "min_lessons", "fail_streak_threshold", "w_attendance", "w_streak", "w_average", "level_medium", "level_high"];
    const upd = () => {
      keys.forEach((k) => { const val = +$(`#s_${k}`).value; $(`#o_${k}`).textContent = k === "absence_threshold" ? `${Math.round(val * 100)}%` : val; });
      const sum = +$("#s_w_attendance").value + +$("#s_w_streak").value + +$("#s_w_average").value;
      $("#wSum").innerHTML = `Сумма весов: <b style="color:${Math.abs(sum - 1) < 0.001 ? "var(--low)" : "var(--critical)"}">${sum.toFixed(2)}</b> (должна быть 1,00)`;
      $("#formula").innerHTML = `R = 100 · ( ${$("#s_w_attendance").value}·min(A / ${$("#s_absence_threshold").value}, 1) + ${$("#s_w_streak").value}·min(S / ${$("#s_fail_streak_threshold").value}, 1) + ${$("#s_w_average").value}·clamp((5 − M) / 3) )<br><span class="small muted">A — доля пропусков, S — серия «2» подряд, M — средний балл. При срабатывании П1 или П2: R = max(R, ${$("#s_level_high").value}), уровень «Критический».</span>`;
    };
    keys.forEach((k) => $(`#s_${k}`).addEventListener("input", upd));
    if (!can.admin()) [...keys, "count_excused"].forEach((k) => ($(`#s_${k}`).disabled = true));
    upd();
    $("#sReset").onclick = () => { const d = { absence_threshold: 0.3, min_lessons: 6, fail_streak_threshold: 3, w_attendance: 0.45, w_streak: 0.3, w_average: 0.25, level_medium: 40, level_high: 70 }; keys.forEach((k) => ($(`#s_${k}`).value = d[k])); $("#s_count_excused").checked = false; upd(); };
    $("#sSave").onclick = async () => {
      const body = Object.fromEntries(keys.map((k) => [k, +$(`#s_${k}`).value]));
      body.count_excused = $("#s_count_excused").checked;
      try { await api("/settings", { method: "PATCH", body: JSON.stringify(body) }); const r = await api("/risk/recalculate", { method: "POST" });
        toast(`Настройки сохранены. Пересчитано ${r.students} студентов, новых оповещений: ${r.new_alerts}`);
      } catch (e) { toast(esc(e.message), "err"); }
    };
  },

  async users(v) {
    if (!can.admin()) { v.innerHTML = `<div class="card">${lockNote("Раздел доступен только администратору (сервер отвечает 403).")}</div>`; return; }
    const users = await api("/users");
    v.innerHTML = `<div class="grid cols-2e">
      <div class="card"><h2>Пользователи системы</h2><table><thead><tr><th>Логин</th><th>ФИО</th><th>Роль</th><th>Статус</th></tr></thead><tbody>
        ${users.map((u) => `<tr><td><b>${esc(u.username)}</b></td><td>${esc(u.full_name)}</td><td><span class="badge role-${u.role}">${ROLE[u.role] || u.role}</span></td><td>${u.is_active ? "Активен" : "Отключён"}</td></tr>`).join("")}</tbody></table></div>
      <div class="card"><h2>Новый пользователь</h2><div class="form-grid">
        <label>Логин<input id="uName" placeholder="curator2"></label>
        <label>Роль<select id="uRole">${Object.entries(ROLE).map(([k, t]) => `<option value="${k}" ${k === "curator" ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="full">ФИО<input id="uFull" placeholder="Фамилия Имя"></label>
        <label class="full">Пароль<input id="uPass" type="password" autocomplete="new-password" placeholder="не короче 8 символов, буквы и цифры"></label></div>
        <div class="modal-actions"><button class="btn btn-primary" id="uSave">Создать пользователя</button></div></div></div>
      <div class="card"><h2>Права ролей</h2><table><thead><tr><th>Действие</th><th>Администратор</th><th>Тьютор</th><th>Куратор</th></tr></thead><tbody>
        ${[["Просмотр риска, студентов, журнала", 1, 1, 1], ["Оповещения: взять в работу, закрыть", 1, 1, 1], ["Журнал: занятия и оценки", 1, 1, 0], ["Добавить / изменить студента", 1, 1, 0], ["Пересчитать риск", 1, 1, 0],
           ["Удалить студента", 1, 0, 0], ["Настройки модуля (П1, П2, веса)", 1, 0, 0], ["Группы и пользователи", 1, 0, 0]]
          .map(([t, ...f]) => `<tr><td>${t}</td>${f.map((x) => `<td class="perm ${x ? "yes" : "no"}">${x ? "✓" : "—"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    $("#uSave").onclick = async () => {
      try { await api("/users", { method: "POST", body: JSON.stringify({ username: $("#uName").value.trim(), full_name: $("#uFull").value.trim(), role: $("#uRole").value, password: $("#uPass").value }) });
        toast("Пользователь создан"); pages.users(v);
      } catch (e) { toast(esc(e.message), "err"); }
    };
  },

  async about(v) {
    v.innerHTML = `<div class="grid cols-2e">
      <div class="card"><h2>Назначение</h2><p data-i18n-html="about_purpose">Модуль аналитики АРМ Тьютора рассчитывает для каждого студента <b>индекс риска отчисления</b> (0–100) по посещаемости и текущим оценкам.
      Если студент пропустил <b>более 30% занятий</b> или получил <b>три двойки подряд</b>, система автоматически отправляет уведомление <b>куратору группы и самому студенту</b>.</p>
      <p class="muted">Повторное уведомление по тому же правилу не отправляется, пока условие не будет снято (эпизод закрыт).</p></div>
      <div class="card"><h2>Уровни риска</h2><table><tbody>
        <tr><td>${badge("critical")}</td><td>сработало П1 или П2 — автоматическое уведомление</td></tr>
        <tr><td>${badge("high")}</td><td>R ≥ 70 — список внимания тьютора</td></tr>
        <tr><td>${badge("medium")}</td><td>40 ≤ R &lt; 70 — наблюдение</td></tr>
        <tr><td>${badge("low")}</td><td>R &lt; 40</td></tr></tbody></table></div>
      <div class="card"><h2>Технологии</h2><p>FastAPI · SQLModel (SQLAlchemy) · SQLite · Streamlit · Docker Compose · pytest. Веб-интерфейс — HTML/CSS/JavaScript без фреймворков.</p>
        <div class="toolbar"><a class="btn" href="swagger/" target="_blank">Swagger UI</a><a class="btn" href="swagger/openapi.json" target="_blank">OpenAPI JSON</a><a class="btn" href="https://github.com/Gulzhanni/applied-is-project-2026" target="_blank">GitHub</a></div></div>
      <div class="card"><h2>Роли и доступ</h2><table><tbody><tr><td><b>Администратор</b></td><td>всё, включая настройки модуля, удаление студентов, пользователей</td></tr><tr><td><b>Тьютор</b></td><td>журнал, оценки, студенты, пересчёт риска, оповещения</td></tr><tr><td><b>Куратор</b></td><td>просмотр данных и работа с оповещениями</td></tr></tbody></table><p class="muted small">Вы вошли как: <b>${esc(auth.user?.username)}</b> (${ROLE[auth.user?.role] || ""})</p></div>
      <div class="card"><h2>Горячие клавиши</h2><p><b>/</b> — поиск студента · <b>R</b> — пересчитать риск · <b>T</b> — сменить тему · <b>Esc</b> — закрыть окно</p></div></div>`;
  },
};

/* ---------------------------------------------------------------- журнал */
async function journalAttendance(box) {
  box.innerHTML = `${can.edit() ? "" : lockNote("Журнал доступен куратору только для чтения. Занятия и оценки вносят тьютор и администратор.")}<div class="card" data-need="edit"><h2>Новое занятие и отметки посещаемости</h2>
    <div class="toolbar"><select id="lGroup">${groupOptions(state.groups[0]?.id, "Группа")}</select><select id="lSubj">${subjectOptions()}</select>
      <input type="date" id="lDate" value="${new Date().toISOString().slice(0, 10)}"><select id="lKind">${Object.entries(KIND).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select>
      <span class="spacer"></span><button class="btn btn-sm" id="allPresent">Все присутствуют</button></div>
    <div class="att-grid" id="attGrid" style="margin-top:14px"></div>
    <div class="modal-actions"><button class="btn btn-primary" id="lSave">Сохранить занятие и пересчитать риск</button></div></div>
    <div class="card"><div class="card-head"><h2>Последние занятия</h2></div><div class="table-wrap"><table><thead><tr><th>Дата</th><th>Группа</th><th>Дисциплина</th><th>Вид</th><th>Отмечено</th><th>Н/б</th><th></th></tr></thead><tbody id="lessons"></tbody></table></div></div>`;
  const marks = {};
  const renderGrid = async () => {
    const studs = await api(`/students?group_id=${$("#lGroup").value}&sort=name`);
    studs.forEach((s) => (marks[s.id] = marks[s.id] || "present"));
    $("#attGrid").innerHTML = studs.map((s) => `<div class="att-row"><span class="small"><b>${esc(s.full_name)}</b></span><span class="seg" data-sid="${s.id}">${Object.entries(ATT).map(([k, t]) => `<button data-v="${k}" class="${marks[s.id] === k ? "on" : ""}">${t}</button>`).join("")}</span></div>`).join("");
    $("#attGrid").dataset.ids = studs.map((s) => s.id).join(",");
  };
  const loadLessons = async () => {
    const rows = await api("/lessons?limit=15");
    $("#lessons").innerHTML = rows.map((l) => `<tr><td>${fmtDate(l.date)}</td><td>${esc(l.group)}</td><td>${esc(l.subject)}</td><td>${KIND[l.kind]}</td><td>${l.marked}</td><td>${l.absent ? `<b style="color:var(--critical)">${l.absent}</b>` : 0}</td><td><button class="btn btn-sm btn-danger" data-dl="${l.id}" data-need="edit">✕</button></td></tr>`).join("");
  };
  $("#lGroup").onchange = renderGrid;
  $("#attGrid").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; const seg = b.parentElement; marks[seg.dataset.sid] = b.dataset.v; $$("button", seg).forEach((x) => x.classList.toggle("on", x === b)); };
  $("#allPresent").onclick = () => { Object.keys(marks).forEach((k) => (marks[k] = "present")); renderGrid(); };
  $("#lSave").onclick = async () => {
    const ids = $("#attGrid").dataset.ids.split(",").map(Number);
    try {
      const r = await api("/lessons", { method: "POST", body: JSON.stringify({ group_id: +$("#lGroup").value, subject_id: +$("#lSubj").value, lesson_date: $("#lDate").value, kind: $("#lKind").value, marks: ids.map((id) => ({ student_id: id, status: marks[id] })) }) });
      toast(`Занятие сохранено. Новых оповещений: <b>${r.recalc.new_alerts}</b>, писем: ${r.recalc.notifications_sent}`); loadLessons(); refreshBadge();
    } catch (e) { toast(esc(e.message), "err"); }
  };
  $("#lessons").onclick = (e) => { const b = e.target.closest("[data-dl]"); if (b) confirmModal("Удалить занятие вместе с отметками?", async () => { await api(`/lessons/${b.dataset.dl}`, { method: "DELETE" }); toast("Занятие удалено"); loadLessons(); }); };
  await renderGrid(); await loadLessons();
}

async function journalGrades(box) {
  box.innerHTML = `${can.edit() ? "" : lockNote("Журнал доступен куратору только для чтения. Занятия и оценки вносят тьютор и администратор.")}<div class="card" data-need="edit"><h2>Выставить оценку</h2><div class="toolbar">
      <select id="gGroup">${groupOptions(state.groups[0]?.id, "Группа")}</select><select id="gStud"></select><select id="gSubj">${subjectOptions()}</select>
      <select id="gVal"><option>5</option><option>4</option><option>3</option><option>2</option></select><input id="gComment" placeholder="Комментарий (необязательно)">
      <button class="btn btn-primary" id="gSave">Сохранить</button></div></div>
    <div class="card"><div class="card-head"><h2>Последние оценки</h2><select id="gFilter"><option value="">Все оценки</option><option value="2">Только «2»</option><option value="5">Только «5»</option></select></div>
      <div class="table-wrap"><table><thead><tr><th>Дата</th><th>Студент</th><th>Дисциплина</th><th>Оценка</th><th>Комментарий</th><th></th></tr></thead><tbody id="gList"></tbody></table></div></div>`;
  const loadStud = async () => { const s = await api(`/students?group_id=${$("#gGroup").value}&sort=name`); $("#gStud").innerHTML = s.map((x) => `<option value="${x.id}">${esc(x.full_name)}</option>`).join(""); };
  const loadList = async () => {
    const rows = await api(`/grades?limit=40${$("#gFilter").value ? `&value=${$("#gFilter").value}` : ""}`);
    $("#gList").innerHTML = rows.map((g) => `<tr><td>${fmtDT(g.graded_at)}</td><td>${esc(g.student)}</td><td>${esc(g.subject)}</td><td><span class="gchip g${g.value}">${g.value}</span></td><td class="muted">${esc(g.comment || "")}</td><td><button class="btn btn-sm btn-danger" data-dg="${g.id}" data-need="edit">✕</button></td></tr>`).join("");
  };
  $("#gGroup").onchange = loadStud; $("#gFilter").onchange = loadList;
  $("#gSave").onclick = async () => {
    try {
      const r = await api("/grades", { method: "POST", body: JSON.stringify({ student_id: +$("#gStud").value, subject_id: +$("#gSubj").value, value: +$("#gVal").value, comment: $("#gComment").value || null }) });
      toast(r.recalc.new_alerts ? `Оценка сохранена. <b>Сработало правило</b> — отправлено писем: ${r.recalc.notifications_sent}` : "Оценка сохранена, риск пересчитан", r.recalc.new_alerts ? "err" : "ok");
      loadList(); refreshBadge();
    } catch (e) { toast(esc(e.message), "err"); }
  };
  $("#gList").onclick = (e) => { const b = e.target.closest("[data-dg]"); if (b) confirmModal("Удалить оценку?", async () => { await api(`/grades/${b.dataset.dg}`, { method: "DELETE" }); toast("Оценка удалена"); loadList(); }); };
  await loadStud(); await loadList();
}

/* ---------------------------------------------------------------- карточка студента */
async function openStudent(id) {
  const d = await api(`/students/${id}`);
  const s = d.student, ex = d.explain;
  const hist = d.history.map((h) => ({ label: fmtDM(h.calc_at), r: h.risk_index }));
  const dedup = hist.filter((h, i) => i === hist.length - 1 || h.label !== hist[i + 1].label);
  const bar = (label, v, max, c) => `<div class="row"><span>${label}</span><div class="bar"><span style="width:${(v / max) * 100}%;background:${c}"></span></div><b>${v}</b></div>`;
  $("#drawer").innerHTML = `
    <div class="drawer-head">${gauge(ex.risk_index, ex.risk_level)}
      <div style="flex:1"><h1 style="color:#fff">${esc(s.full_name)}</h1><div class="muted">${esc(s.group_name)} · ${esc(s.email)}</div>
        <div style="margin-top:8px">${badge(ex.risk_level)}</div></div>
      <button class="icon-btn" id="dClose" style="background:rgba(255,255,255,.15);color:#fff;border:0">✕</button></div>
    <div class="drawer-body">
      ${ex.rules.map((r) => `<div class="rule-chip">⚑ ${r.code === "ABSENCE_30" ? "П1" : "П2"} · ${esc(r.title)}: ${esc(r.details)}</div>`).join("")}
      <div class="card"><h2>Из чего сложился индекс</h2><div class="breakdown">
        ${bar(`Посещаемость (пропуски ${pct(ex.absence_rate)})`, ex.contrib_att, 100, "var(--critical)")}
        ${bar(`Серия «2» подряд: ${ex.fail_streak}`, ex.contrib_ser, 100, "var(--high)")}
        ${bar(`Средний балл: ${ex.avg_grade ?? "—"}`, ex.contrib_avg, 100, "var(--medium)")}
        <div class="muted small">Базовый индекс: ${ex.base_index}${ex.risk_index > ex.base_index ? ` → поднят до ${ex.risk_index} из-за сработавшего правила` : ""}. Проведено занятий: ${ex.lessons_held}, пропущено: ${ex.absences}.</div></div></div>
      <div class="card chart"><h2>История индекса риска</h2>${lineChart(dedup, "r", { max: 100, h: 180, bands: [{ v: 70, t: "70", c: "var(--high)" }] })}</div>
      <div class="grid cols-2e">
        <div class="card"><h2>Посещаемость по дисциплинам</h2><table><thead><tr><th>Дисциплина</th><th>Занятий</th><th>Н/б</th><th>Уваж.</th></tr></thead><tbody>
          ${d.attendance_by_subject.map((a) => `<tr><td>${esc(a.subject)}</td><td>${a.held}</td><td>${a.absent ? `<b style="color:var(--critical)">${a.absent}</b>` : 0}</td><td>${a.excused}</td></tr>`).join("")}</tbody></table></div>
        <div class="card"><h2>Оценки (новые слева)</h2><div class="grade-chips">${d.grades.map((g) => `<span class="gchip g${g.value}" title="${esc(g.subject)}, ${fmtDate(g.graded_at)}">${g.value}</span>`).join("") || `<span class="muted">Оценок нет</span>`}</div>
          <h3 style="margin-top:16px" data-need="edit">Быстро выставить оценку</h3><div class="toolbar" data-need="edit"><select id="qSubj">${subjectOptions()}</select><select id="qVal"><option>5</option><option>4</option><option>3</option><option>2</option></select><button class="btn btn-sm btn-primary" id="qSave">Сохранить</button></div></div>
      </div>
      <div class="card"><h2>Куратор</h2>${d.curator ? person(d.curator.full_name, d.curator.email) : "—"}</div>
      <div class="card"><h2>Оповещения</h2>${d.alerts.map((a) => `<div style="display:flex;gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line)"><span class="badge b-${a.status}">${ALERT_ST[a.status]}</span><span>${RULE[a.rule_code]}</span><span class="muted small" style="margin-left:auto">${fmtDT(a.triggered_at)}</span></div>`).join("") || `<span class="muted">Оповещений не было</span>`}</div>
    </div>`;
  $("#drawer").classList.add("open"); $("#drawerBackdrop").classList.add("open");
  $("#dClose").onclick = closeDrawer;
  $("#qSave").onclick = async () => {
    const r = await api("/grades", { method: "POST", body: JSON.stringify({ student_id: s.id, subject_id: +$("#qSubj").value, value: +$("#qVal").value }) });
    toast(r.recalc.new_alerts ? "Сработало правило — уведомления отправлены" : "Оценка сохранена", r.recalc.new_alerts ? "err" : "ok");
    openStudent(s.id); refreshBadge();
  };
}
function closeDrawer() { $("#drawer").classList.remove("open"); $("#drawerBackdrop").classList.remove("open"); }

/* ---------------------------------------------------------------- модальные окна */
function openModal(html, onOk, okText = "Сохранить") {
  $("#modal").innerHTML = `${html}<div class="modal-actions"><button class="btn" id="mCancel">Отмена</button><button class="btn btn-primary" id="mOk">${okText}</button></div>`;
  $("#modalBackdrop").classList.add("open");
  $("#mCancel").onclick = closeModal;
  $("#mOk").onclick = async () => { try { await onOk(); closeModal(); } catch (e) { toast(esc(e.message), "err"); } };
}
function closeModal() { $("#modalBackdrop").classList.remove("open"); }
function confirmModal(text, onOk) { openModal(`<h2>Подтверждение</h2><p>${text}</p>`, onOk, "Удалить"); }

function studentForm(s, done) {
  openModal(`<h2>${s ? "Редактировать студента" : "Новый студент"}</h2><div class="form-grid">
      <label class="full">ФИО<input id="sfName" value="${esc(s?.full_name || "")}" placeholder="Фамилия Имя"></label>
      <label class="full">E-mail<input id="sfEmail" type="email" value="${esc(s?.email || "")}" placeholder="name@student.aiu.example"></label>
      <label>Группа<select id="sfGroup">${groupOptions(s?.group_id, "—")}</select></label>
      <label>Статус<select id="sfStatus">${[["active", "Обучается"], ["academic_leave", "Академ. отпуск"], ["expelled", "Отчислен"]].map(([k, t]) => `<option value="${k}" ${s?.status === k ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>`,
  async () => {
    const body = { full_name: $("#sfName").value, email: $("#sfEmail").value, group_id: +$("#sfGroup").value, status: $("#sfStatus").value };
    if (s) await api(`/students/${s.id}`, { method: "PATCH", body: JSON.stringify(body) });
    else await api("/students", { method: "POST", body: JSON.stringify(body) });
    toast(s ? "Изменения сохранены" : "Студент добавлен"); done && done();
  });
}

/* ---------------------------------------------------------------- навигация */
const TITLES = { dashboard: "Дашборд", students: "Студенты", alerts: "Оповещения", journal: "Журнал", notifications: "Уведомления", groups: "Группы и кураторы", settings: "Настройки модуля", users: "Пользователи", about: "О системе" };
async function route() {
  const page = (location.hash.slice(1).split("?")[0] || "dashboard");
  const fn = pages[page] || pages.dashboard;
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.page === page));
  $("#pageTitle").textContent = TITLES[page] || "Дашборд";
  $("#pageSub").textContent = "";
  $(".sidebar").classList.remove("open");
  const v = $("#view");
  v.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div>`;
  try { await fn(v); } catch (e) { v.innerHTML = `<div class="card empty">Ошибка загрузки: ${esc(e.message)}</div>`; }
}
async function refreshBadge() { const d = await api("/risk/dashboard"); $("#navAlerts").textContent = d.new_alerts || ""; }
async function loadRefs() { [state.groups, state.subjects, state.curators] = await Promise.all([api("/groups"), api("/subjects"), api("/curators")]); }

document.addEventListener("click", (e) => {
  const st = e.target.closest("[data-student]");
  if (st && !e.target.closest("button:not([data-student])")) openStudent(st.dataset.student);
});
$("#drawerBackdrop").onclick = closeDrawer;
$("#modalBackdrop").onclick = (e) => { if (e.target.id === "modalBackdrop") closeModal(); };
$("#burger").onclick = () => $(".sidebar").classList.toggle("open");
$("#btnRecalc").onclick = async () => {
  const r = await api("/risk/recalculate", { method: "POST" });
  toast(`Пересчитано: ${r.students} студентов. Критический: ${r.levels.critical}. Новых оповещений: ${r.new_alerts}`);
  refreshBadge(); route();
};
const setTheme = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem("theme", t); };
$("#themeToggle").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
setTheme(localStorage.getItem("theme") || "light");

let gs;
$("#globalSearch").addEventListener("input", (e) => {
  clearTimeout(gs);
  const q = e.target.value.trim();
  if (!q) return $("#searchResults").classList.remove("open");
  gs = setTimeout(async () => {
    const rows = (await api(`/students?search=${encodeURIComponent(q)}&limit=8`));
    $("#searchResults").innerHTML = rows.map((s) => `<div data-student="${s.id}"><span>${esc(s.full_name)} <span class="muted small">${esc(s.group_name)}</span></span>${badge(s.risk_level)}</div>`).join("") || `<div class="muted">Не найдено</div>`;
    $("#searchResults").classList.add("open");
  }, 200);
});
document.addEventListener("click", (e) => { if (!e.target.closest(".search-global")) $("#searchResults").classList.remove("open"); });
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, select")) { if (e.key === "Escape") e.target.blur(); return; }
  if (e.key === "/") { e.preventDefault(); $("#globalSearch").focus(); }
  if (e.key === "Escape") { closeDrawer(); closeModal(); }
  if (e.key.toLowerCase() === "t") $("#themeToggle").click();
  if (e.key.toLowerCase() === "r" && can.edit()) $("#btnRecalc").click();
});
window.addEventListener("hashchange", route);

async function boot() { await loadRefs(); await refreshBadge(); await route(); }
$("#loginForm").addEventListener("submit", doLogin);
$("#btnLogout").onclick = logout;
if (auth.token) { renderUser(); boot().catch(() => {}); } else showLogin();
