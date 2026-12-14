"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)],
  app = $("#app"),
  modal = $("#modal");
const e = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (name, size = 19) =>
  name
    ? `<svg aria-hidden="true" width="${size}" height="${size}" class="ico"><use href="/icons.svg#${name}"/></svg>`
    : "";
const btn = (text, act, ic = "", cls = "", id = "") =>
  `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${e(id)}" aria-label="${e(text)}" title="${e(text)}">${icon(ic, 17)}<span>${e(text)}</span></button>`;
const submit = (label, ic = "check") =>
  `<button class="btn primary" type="submit">${icon(ic, 17)}${e(label)}</button>`;
const logo = `<div class="brand"><img alt="" src="/brand.svg">FaceAttend</div>`;
const avatar = (name) =>
  `<i class="avatar">${e(
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((n) => n[0])
      .join("")
      .toUpperCase(),
  )}</i>`;
const tag = (s, colour = "") =>
  `<span class="tag ${colour || { Present: "good", Absent: "bad", Pending: "warn", Open: "info", Active: "good" }[s] || ""}">${e(s)}</span>`;
const empty = (title, caption, ic = "calendar-days", action = "") =>
  `<div class="empty"><i>${icon(ic, 25)}</i><strong>${e(title)}</strong><p>${e(caption)}</p>${action}</div>`;
const field = (label, name, value = "", type = "text", extra = "required") =>
  `<label>${e(label)}<input name="${name}" type="${type}" value="${e(value)}" ${extra}></label>`;
const opt = (v, t, s) =>
  `<option value="${e(v)}" ${String(v) === String(s) ? "selected" : ""}>${e(t)}</option>`;
const select = (name, items, value = "", prompt = "", auto = false) =>
  `<select aria-label="${e(prompt || name)}" name="${name}" ${auto ? "data-auto" : "required"}>${prompt ? opt("", prompt, value) : ""}${items.map((x) => (Array.isArray(x) ? opt(x[0], x[1], value) : opt(x, x, value))).join("")}</select>`;
const table = (cols, rows) =>
  `<div class="scroll"><table><thead><tr>${cols.map((t) => `<th>${e(t)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const row = (...cells) =>
  `<tr>${cells.map((v) => `<td>${v}</td>`).join("")}</tr>`;
const person = (name, desc) =>
  `<div class="person">${avatar(name)}<div><b>${e(name)}</b><small>${e(desc)}</small></div></div>`;
const pretty = (d, long = false) =>
  new Date(d + "T12:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: long ? "long" : "short",
    ...(long ? { weekday: "long", year: "numeric" } : { year: "numeric" }),
  });
const uniq = (list) => [...new Set(list.filter(Boolean))].sort();
const sum = (rows, status) => rows.filter((r) => r.status === status).length;
const rate = (rows) => {
  const n = rows.length - sum(rows, "Pending");
  return n ? Math.round((100 * sum(rows, "Present")) / n) : null;
};
const pct = (r) => (r == null ? "—" : r + "%");
const byId = (id) => D.students.find((s) => s.id === Number(id));
const isAdmin = () => D.role === "admin",
  isStudent = () => D.role === "student";
const notice = $("#toast");
let toastHandle;
function toast(msg) {
  clearTimeout(toastHandle);
  notice.textContent = msg;
  notice.hidden = false;
  toastHandle = setTimeout(() => (notice.hidden = true), 4600);
}
let D = null,
  page = "overview",
  current = "",
  filters = {},
  search = "",
  studentClass = "",
  galleryPage = 0,
  loading = false,
  media = null,
  generation = 0,
  mode = "login";
let invite = new URLSearchParams(location.hash.slice(1)).get("invite");
if (invite) {
  history.replaceState(null, "", location.pathname);
  mode = "register";
}
async function api(action, values = {}, files = null) {
  const headers = { "X-Attendance": "1" };
  let body;
  if (files) {
    body = new FormData();
    for (const [k, v] of Object.entries({ action, ...values, ...files }))
      body.append(k, v);
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ action, ...values });
  }
  const r = await fetch("/api/system", { method: "POST", headers, body });
  if (r.ok && action === "export") return r.blob();
  const data = await r
    .json()
    .catch(() => ({ error: "Server unavailable. Refresh and try again." }));
  if (!r.ok) {
    if ((r.status === 401 || r.status === 403) && D && action === "dashboard") {
      D = null;
      closeModal();
      authView("login");
    }
    throw Error(data.error || "Unable to save. Please retry.");
  }
  return data;
}
function warn(err) {
  const box = modal.open ? modal.querySelector(".error") : $("#err");
  if (box) {
    box.textContent = err.message;
    box.scrollIntoView({ block: "nearest" });
  } else toast(err.message);
}
async function run(fn, el) {
  if (loading) return;
  loading = true;
  if (el) el.disabled = true;
  const err = modal.open ? modal.querySelector(".error") : $("#err");
  if (err) err.textContent = "";
  document.body.classList.add("working");
  try {
    await fn();
  } catch (error) {
    warn(error);
  } finally {
    loading = false;
    if (el) el.disabled = false;
    document.body.classList.remove("working");
  }
}
function show(title, content, wide = false) {
  stopMedia();
  modal.className = wide ? "wide" : "";
  modal.innerHTML = `<header><h2 id="dialogTitle">${e(title)}</h2>${btn("Close", "dismiss", "x", "icon")}</header><div class="modalBody">${content}<p class="error" role="alert"></p></div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function closeModal() {
  stopMedia();
  modal.close();
  modal.replaceChildren();
  if (changed && D) {
    changed = false;
    refresh().catch(warn);
  }
}
modal.oncancel = (ev) => {
  ev.preventDefault();
  closeModal();
};
function authView(step = "login") {
  const role = location.pathname.slice(1);
  const labels = { admin: "Admin", teacher: "Teacher", student: "Student" };
  const label = Object.hasOwn(labels, role) ? labels[role] : "";
  const descriptions = {
    admin: "Manage courses, student details and face enrollment.",
    teacher: "Start supervised classroom attendance and review your register.",
    student: "Check your own attendance and download reports.",
  };

  mode = step;
  const login = mode === "login",
    join = mode === "register";
  app.innerHTML = `<main class="auth"><section class="authLeft">${logo}<form id="auth">
 <h1>${login ? (label ? label + " portal" : "Welcome back") : join ? "Activate your account" : "Reset your password"}</h1>
 <p>${login ? (label ? descriptions[role] : "Sign in to your attendance workspace.") : join ? "Use the email associated with your invitation." : "Enter your email and private recovery key."}</p>
 ${
   login
     ? `<div class="roles">${Object.entries(labels)
         .map(
           ([k, v]) =>
             `<a class="${k === role ? "active" : ""}" href="/${k}">${v}</a>`,
         )
         .join("")}</div>`
     : ""
 }
 ${join ? field("Full name", "name", "", "text", 'required maxlength="80" autocomplete="name"') : ""}
 ${field("Email address", "email", "", "email", 'required placeholder="you@college.edu" autocomplete="username"')}
 ${!login && !join ? field("Recovery key", "code", "", "password") : ""}
 <div class="password">${field(login ? "Password" : "New password", "password", "", "password", 'required maxlength="128" minlength="' + (login ? 8 : 10) + '" placeholder="' + (login ? "Enter your password" : "At least 10 characters") + '" autocomplete="' + (login ? "current-password" : "new-password") + '"')}${btn("Show password", "eye", "eye", "icon")}</div>
 ${login ? btn("Forgot password?", "recover", "", "link") : ""}<p class="error" role="alert" id="err"></p>
 ${submit(login ? "Sign in" : join ? "Activate account" : "Reset password", "arrow-right")}
 ${login ? `<div class="hint">${icon("mail")}<span><b>Joining a class?</b> Open your private invitation link to set up your account.</span></div>` : btn("Back to sign in", "login", "arrow-left", "link")}
 </form><small>${icon("shield-check", 16)} Your account determines your access</small></section>
 <section class="art"><div class="artInner"><div class="kicker">${icon("scan-face", 21)} FACE RECOGNITION ATTENDANCE</div><h2>Every class.<br><em>Every check-in.</em></h2>
 <p>Take attendance, review class trends and follow each student’s progress in one place.</p>
 <div class="illustration" aria-hidden="true"><div class="orbit"></div><div class="identity"><div class="portrait"><div class="head"></div><div class="shoulder"></div><i></i></div><div class="idLines"><i></i><i></i><i></i></div><div class="barcode"></div></div><div class="floating">${icon("circle-check", 24)} Attendance recorded</div><div class="floatScan">${icon("scan-face", 44)}</div></div>
 </div></section></main>`;
}
function recovery(code) {
  show(
    "Keep your recovery key",
    `<p>Save this key privately before signing in. You’ll need it to reset your password. It replaces any previous key.</p><input id="secret" readonly value="${e(code)}"><div class="actions">${btn("Copy key", "copy", "copy")}${btn("Continue to sign in", "dismiss", "arrow-right", "primary")}</div>`,
  );
}
const titles = {
  overview: "Overview",
  students: "Students",
  courses: "Courses & classes",
  attendance: "Attendance",
  reports: "Reports",
  access: "People & access",
  settings: "Settings",
  profile: "My profile",
};
function shell() {
  if (location.pathname !== "/" + D.role)
    history.replaceState(null, "", "/" + D.role);
  titles.attendance = isStudent() ? "My attendance" : "Attendance";
  titles.students = isAdmin() ? "Students" : "Class roster";
  const roleNames = {
    admin: "Administration",
    teacher: "Teaching",
    student: "Student hub",
  };

  const links = [
    ["overview", "layout-dashboard"],
    ...(isAdmin() ? [["courses", "book-open"]] : []),
    ...(!isStudent() ? [["students", "users"]] : []),
    ["attendance", "calendar-check-2"],
    ["reports", "chart-no-axes-combined"],
    ...(isAdmin() ? [["access", "shield-check"]] : []),
    ...(isStudent() ? [["profile", "id-card"]] : []),
    ["settings", "settings"],
  ];
  app.innerHTML = `<div class="layout">
 <aside>${logo}<div class="workspace">${icon("school", 21)}<div><strong>${e(D.workspace)}</strong><small>${e(D.role)} portal</small></div></div>
 <div class="navTitle">${roleNames[D.role].toUpperCase()}</div><nav>${links.map(([k, i]) => btn(titles[k], "nav", i, page === k ? "selected" : "", k)).join("")}</nav>
 <div class="bottom">${btn("Help & guide", "help", "circle-help")}${btn("Sign out", "logout", "log-out")}</div></aside>
 <div class="shade" data-act="menu"></div>
 <main class="main"><div class="top">${btn("Menu", "menu", "menu", "icon mobile")}<strong>${titles[page]}</strong><div class="push"></div><span class="today">${icon("calendar-days", 16)}${pretty(D.day, true)}</span>${btn("Refresh", "refresh", "refresh-cw", "icon")}
 <button data-act="nav" data-id="settings" class="user">${person(D.name, D.role)}${icon("chevron-down", 15)}</button></div>
 <div id="content"></div></main></div>`;
  const render = {
    overview,
    students: studentsView,
    courses: courseView,
    attendance: attendanceView,
    reports: reportsView,
    access: accessView,
    settings: settingsView,
    profile: profileView,
  };
  $("#content").innerHTML = render[page]();
  document.title = titles[page] + " · FaceAttend";
}
async function refresh() {
  D = await api("dashboard");
  shell();
}
function go(where, id = "") {
  page = where;
  current = id;
  filters = {};
  search = "";
  studentClass = "";
  shell();
  window.scrollTo(0, 0);
}
const heading = (title, sub, buttons = "") =>
  `<div class="heading"><div><h1>${e(title)}</h1><p>${e(sub)}</p></div><div class="actions">${buttons}</div></div>`;
const newSession = () => btn("Start session", "newSession", "plus", "primary");
const addStudent = () =>
  btn("Add student", "edit", "user-plus", D.students.length ? "" : "primary");
function stats(items) {
  return `<div class="stats">${items.map(([label, value, ic, color, hint]) => `<div class="card metric"><div class="flex"><span>${e(label)}</span><i class="${color}">${icon(ic, 20)}</i></div><strong>${e(value)}</strong><small>${e(hint)}</small></div>`).join("")}</div>`;
}
function chart() {
  const days = Array.from({ length: 7 }, (_, i) => {
    let t = new Date(D.day + "T12:00Z");
    t.setUTCDate(t.getUTCDate() + i - 6);
    return t.toISOString().slice(0, 10);
  });
  const values = days.map((d) => rate(D.records.filter((r) => r.date === d)));
  return `<section class="card graph"><header><div><h2>Attendance trend</h2><small>Daily rate · Last 7 days</small></div>${tag("7 days", "info")}</header>
 <div class="chart"><div class="ticks">${[100, 75, 50, 25, 0].map((n) => `<span>${n}%</span>`).join("")}</div>
 <div class="bars">${days.map((d, i) => `<div title="${pretty(d)} · ${pct(values[i])}"><svg viewBox="0 0 44 130" preserveAspectRatio="none" aria-hidden="true"><rect x="1" y="0" width="42" height="130" fill="#f0f4fc" rx="6"/><rect x="1" y="${130 - 1.3 * (values[i] || 0)}" width="42" height="${1.3 * (values[i] || 0)}" rx="5" fill="${i === 6 ? "#354ee3" : "#8496ff"}"/></svg><b>${pct(values[i])}</b><small>${new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short" })}</small></div>`).join("")}</div></div></section>`;
}
function overview() {
  const today = D.records.filter((r) => r.date === D.day),
    pupil = isStudent(),
    rows = pupil ? D.records : today,
    n = rate(rows);
  const atRisk = D.students
    .map((s) => ({ ...s, rate: rate(D.records.filter((r) => r.id === s.id)) }))
    .filter((s) => s.rate !== null && s.rate < D.minimum)
    .sort((a, b) => a.rate - b.rate);
  const start = !pupil && D.students.length === 0;
  const pending = D.lessons.filter((l) => !l.closed);
  const metrics = pupil
    ? [
        [
          "Attendance rate",
          pct(n),
          "chart-pie",
          "info",
          "Target " + D.minimum + "%",
        ],
        [
          "Present",
          sum(rows, "Present"),
          "circle-check",
          "good",
          "Sessions attended",
        ],
        ["Absent", sum(rows, "Absent"), "user-x", "bad", "Sessions missed"],
        ["Pending", sum(rows, "Pending"), "clock-3", "warn", "Awaiting a mark"],
      ]
    : [
        [
          "Total students",
          D.students.length,
          "users",
          "info",
          D.sections.length + (D.sections.length === 1 ? " class" : " classes"),
        ],
        [
          "Present",
          sum(rows, "Present"),
          "user-check",
          "good",
          "Check-ins today",
        ],
        ["Absent", sum(rows, "Absent"), "user-x", "bad", "Absences today"],
        [
          "Attendance rate",
          pct(n),
          "chart-pie",
          "violet",
          sum(today, "Pending") + " pending today",
        ],
      ];
  return (
    heading(
      "Welcome, " + D.name.split(" ")[0],
      pupil
        ? "Here’s your personal attendance summary."
        : D.role === "teacher"
          ? D.scope + " · Your class today"
          : "Here’s how attendance looks today.",
      pupil
        ? btn("My reports", "nav", "file-text", "primary", "reports")
        : (isAdmin() ? addStudent() : "") + (start ? "" : newSession()),
    ) +
    (start
      ? `<div class="onboard"><div><h2>Set up your first class</h2><p>${isAdmin() ? "Set up Courses & classes, add students and enroll faces. Invite a teacher to run classroom attendance." : "Ask your administrator to add students to your class."}</p></div>${btn("View guide", "help", "arrow-right")}</div>`
      : "") +
    (pupil && n !== null && n < D.minimum
      ? `<div class="alert">${icon("triangle-alert")} Your attendance is below the ${D.minimum}% target. Review your subject breakdown in Reports.</div>`
      : "") +
    stats(metrics) +
    `<div class="duo">${chart()}<section class="card side"><header><h2>${pupil ? "My subjects" : "Below target"}</h2>${tag(D.minimum + "% target", "warn")}</header>
 ${
   pupil
     ? breakdown(rows, "subject")
     : atRisk.length
       ? atRisk
           .slice(0, 4)
           .map(
             (s) =>
               `<div class="item">${person(s.name, s.section)}${tag(pct(s.rate), "bad")}</div>`,
           )
           .join("") +
         btn("View reports", "nav", "arrow-right", "link", "reports")
       : empty(
           "No alerts",
           D.records.length
             ? "No marked attendance is below target."
             : "Alerts appear once attendance is marked.",
           "shield-check",
         )
 }</section></div>
 <section class="card"><header><h2>${pupil ? "Recent attendance" : pending.length ? "Open sessions" : "Recent sessions"}</h2>${btn("View all", "nav", "arrow-right", "link", "attendance")}</header>${pupil ? recordsTable(rows.slice(0, 5)) : sessionsTable((pending.length ? pending : D.lessons).slice(0, 5))}</section>`
  );
}
function studentsView() {
  const rows = D.students.filter(
    (s) =>
      (!studentClass || s.section === studentClass) &&
      [s.name, s.roll, s.id, s.department, s.section]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    heading(
      "Student directory",
      D.students.length +
        (D.students.length === 1
          ? " registered student across "
          : " registered students across ") +
        D.sections.length +
        (D.sections.length === 1 ? " class" : " classes"),
      isAdmin() ? addStudent() : "",
    ) +
    `<section class="card"><header class="filters"><div class="search">${icon("search", 17)}<input id="search" aria-label="Search" placeholder="Search name, roll or ID" value="${e(search)}"></div>${select("class", D.sections, studentClass, "All classes", true)}</header>${
      rows.length
        ? table(
            [
              "Student",
              "Roll no.",
              "Class",
              "Attendance",
              ...(isAdmin() ? ["Face samples"] : []),
              "",
            ],
            rows.map((s) =>
              row(
                person(s.name, "ID " + s.id),
                e(s.roll),
                e(s.section),
                pct(rate(D.records.filter((r) => r.id === s.id))),
                ...(isAdmin()
                  ? [
                      (s.samples
                        ? tag(
                            s.usable >= 3
                              ? s.samples + " saved"
                              : s.usable
                                ? s.usable + " / 3"
                                : s.samples + " previous",
                            s.usable >= 3 ? "good" : "warn",
                          )
                        : "") +
                        btn(
                          s.usable >= 3 ? "Add samples" : "Enroll face",
                          "enroll",
                          "scan-face",
                          "link",
                          s.id,
                        ),
                    ]
                  : []),
                btn("Profile", "profile", "chevron-right", "link", s.id),
              ),
            ),
          )
        : empty(
            "No students found",
            D.students.length
              ? "Try another search or class."
              : "Your class roster will appear here.",
            "users",
          )
    }</section>`
  );
}
function profile(s) {
  let rows = D.records.filter((r) => r.id === s.id);
  return `<div class="item">${person(s.name, s.section + " · Roll " + s.roll)}${tag(pct(rate(rows)) + " attendance", "info")}</div>
 <dl>${Object.entries({
   id: "Student ID",
   email: "Email",
   department: "Department",
   course: "Course",
   year: "Year",
   semester: "Semester",
   phone: "Phone",
   dob: "Date of birth",
   address: "Address",
 })
   .filter(([k]) => s[k])
   .map(([k, v]) => `<div><dt>${v}</dt><dd>${e(s[k])}</dd></div>`)
   .join("")}</dl>
 ${isAdmin() ? `<div class="actions">${btn("Edit", "edit", "pencil", "", s.id)}${btn("Capture face", "enroll", "scan-face", "primary", s.id)}${s.samples ? btn("Samples (" + s.samples + ")", "gallery", "camera", "", s.id) : ""}${btn("Remove", "delete", "trash-2", "danger", s.id)}</div>` : ""}
 <h3>Attendance by subject</h3>${breakdown(rows, "subject")}`;
}
function profileView() {
  return (
    heading(
      "My profile",
      "Contact your administrator to correct your details.",
    ) +
    `<section class="card padded">${D.students.length ? profile(D.students[0]) : "No profile linked."}</section>`
  );
}
function editStudent(s = {}) {
  const data = {
    name: "Full name",
    id: "Student ID",
    roll: "Roll number",
    email: "Email",
    section: "Class / section",
    department: "Department",
    course: "Course",
    year: "Year",
    semester: "Semester",
    phone: "Phone (optional)",
    dob: "Date of birth (optional)",
    address: "Address (optional)",
  };
  const types = { email: "email", phone: "tel", dob: "date" };
  const extra = {
    id: 'pattern="[0-9]{1,9}" inputmode="numeric" ' + (s.id ? "readonly" : ""),
    phone: 'pattern="[0-9]{10}" placeholder="10 digits"',
    section: 'list="sections" placeholder="BCA 2A"',
    year: 'placeholder="2nd Year"',
    semester: 'placeholder="Semester-3"',
    roll: 'maxlength="20"',
  };
  show(
    s.id ? "Edit student" : "Add student",
    `<form id="studentForm" data-id="${s.id || ""}">${
      D.courses.length
        ? `<label>Use saved course${select(
            "preset",
            D.courses.map((c) => [c.section, c.course + " · " + c.section]),
            s.section,
            "Choose class to auto-fill",
            true,
          )}</label>`
        : ""
    }<datalist id="sections">${uniq([
      ...D.sections,
      ...D.courses.map((c) => c.section),
    ])
      .map((v) => opt(v, v, ""))
      .join("")}</datalist><div class="grid">${Object.entries(data)
      .map(([k, v]) =>
        field(
          v,
          k,
          s[k],
          types[k],
          (["address", "phone", "dob"].includes(k) ? "" : "required ") +
            (extra[k] || ""),
        ),
      )
      .join("")}
 <label>Gender${select("gender", ["Female", "Male", "Other", "Prefer not to say"], s.gender || "Prefer not to say", "Select gender")}</label></div><p class="note">Students with the same class name appear together. Changing an email suspends the old student login.</p>${submit("Save student")}</form>`,
    true,
  );
}
function sessionsTable(list) {
  if (!list.length)
    return empty(
      "No sessions yet",
      "Start a session to record class attendance.",
      "book-open",
    );
  return table(
    ["Subject", "Class", "Date", "Period", "Status", ""],
    list.map((l) =>
      row(
        "<b>" + e(l.subject) + "</b>",
        e(l.section),
        pretty(l.date),
        e(l.period),
        tag(l.closed ? "Closed" : "Open"),
        btn("View", "session", "chevron-right", "link", l.key),
      ),
    ),
  );
}
function recordsTable(list) {
  if (!list.length)
    return empty(
      "No matching records",
      "Attendance will appear here once recorded.",
      "calendar-check-2",
    );
  return table(
    [
      "Date",
      ...(isStudent() ? [] : ["Student"]),
      "Subject",
      "Period",
      "Time",
      "Status",
      "Method",
      ...(isAdmin() ? [""] : []),
    ],
    list.map((r) =>
      row(
        pretty(r.date),
        ...(isStudent() ? [] : [person(r.name, r.roll + " · " + r.section)]),
        e(r.subject),
        e(r.period || "—"),
        e(r.time || "—"),
        tag(r.status),
        e(r.method || "—"),
        ...(isAdmin()
          ? [
              r.lesson
                ? ""
                : btn(
                    "Correct",
                    "legacy",
                    "pencil",
                    "link",
                    D.records.indexOf(r),
                  ),
            ]
          : []),
      ),
    ),
  );
}
function attendanceView() {
  if (isStudent())
    return (
      heading(
        "My attendance",
        "Only your records are shown. Times are in IST.",
      ) + `<section class="card">${recordsTable(D.records)}</section>`
    );
  const l = D.lessons.find((r) => r.key === current);
  if (!l)
    return (
      heading(
        "Class sessions",
        "Choose a session to take attendance or review earlier marks.",
        newSession(),
      ) +
      `<section class="card">${sessionsTable(D.lessons)}</section>` +
      (isAdmin()
        ? `<section class="card"><header><h2>Daily attendance archive</h2>${btn("Import CSV", "import", "upload")}</header>${recordsTable(D.records.filter((r) => !r.lesson))}</section>`
        : "")
    );
  const list = D.records.filter((r) => r.lesson === l.key);
  return (
    btn("All sessions", "nav", "arrow-left", "link", "attendance") +
    heading(
      l.subject,
      l.section + " · " + pretty(l.date) + " · " + l.period,
      l.closed
        ? isAdmin()
          ? btn("Reopen session", "reopen", "rotate-ccw")
          : tag("Closed")
        : (l.date === D.day
            ? btn("Classroom scanner", "scan", "scan-face", "primary")
            : "") + btn("Close session", "closeSession", "circle-check"),
    ) +
    `<section class="card"><header><div class="actions">${["Present", "Absent", "Pending"].map((k) => tag(k + " · " + sum(list, k), { Present: "good", Absent: "bad", Pending: "warn" }[k])).join("")}</div>${btn("Report", "lessonReport", "file-down")}</header>${table(
      [
        "Student",
        "Status",
        "Time",
        "Method",
        ...(l.closed ? [] : ["Mark attendance"]),
      ],
      list.map((r) =>
        row(
          person(r.name, r.roll),
          tag(r.status),
          e(r.time || "—"),
          e(r.method || "—"),
          ...(l.closed
            ? []
            : [
                `<div class="actions">${["Present", "Absent", "Pending"].map((s, j) => btn(s, "mark", ["check", "x", "rotate-ccw"][j], s === r.status ? "chosen " + ["positive", "negative", "neutral"][j] : j === 2 ? "icon" : "", r.id + "|" + s)).join("")}</div>`,
              ]),
        ),
      ),
    )}</section>`
  );
}
function newLesson() {
  if (!D.sections.length)
    return show(
      "Set up a class",
      `<p>Add a student before starting attendance.</p>${isAdmin() ? addStudent() : ""}`,
    );
  show(
    "Start a session",
    `<form id="lessonForm"><label>Class${select("section", D.sections, D.sections[0])}</label>${field("Subject", "subject", "", "text", 'required maxlength="65" list="subjects" placeholder="Computer networks"')}<datalist id="subjects">${uniq(
      uniq([
        ...D.courses
          .filter((c) => c.section === D.sections[0])
          .flatMap((c) => c.subjects),
        ...D.lessons.map((l) => l.subject),
      ]),
    )
      .map((t) => opt(t, t, ""))
      .join("")}</datalist>
 <div class="grid">${field("Date", "date", D.day, "date", 'required max="' + D.day + '"')}${field("Period", "period", "Period 1", "text", 'required maxlength="24"')}</div><p>Students start as Pending. Closing the session marks remaining students Absent.</p>${submit("Start session", "play")}</form>`,
  );
}
function breakdown(rows, key) {
  const groups = uniq(rows.map((r) => r[key]));
  if (!groups.length)
    return empty("No marks yet", "Check back after a session.", "book-open");
  return groups
    .map((k) => {
      let rs = rows.filter((r) => r[key] === k),
        v = rate(rs);
      return `<div class="breakdown"><div class="flex"><b>${e(k)}</b><span>${sum(rs, "Present")} / ${rs.length - sum(rs, "Pending")} · ${pct(v)}</span></div><progress max="100" value="${v || 0}" class="${v !== null && v < D.minimum ? "low" : ""}"></progress></div>`;
    })
    .join("");
}
function reportRows() {
  return D.records.filter((r) =>
    Object.entries(filters).every(
      ([k, v]) =>
        !v ||
        (k === "from"
          ? r.date >= v
          : k === "to"
            ? r.date <= v
            : k === "student"
              ? String(r.id) === String(v)
              : r[k] === v),
    ),
  );
}
function reportsView() {
  const rows = reportRows();
  const list = (k) => uniq(D.records.map((r) => r[k]));
  const filter = (k, items, label) =>
    select(k, items, filters[k], "All " + label, true);
  const risk = D.students
    .map((s) => [s, rate(rows.filter((r) => r.id === s.id))])
    .filter(([s, v]) => v !== null && v < D.minimum);
  return (
    heading(
      "Attendance reports",
      "Filter the register and download the matching rows.",
      ["pdf", "xlsx", "csv"]
        .map((f, i) =>
          btn(
            ["PDF", "Excel", "CSV"][i],
            "export",
            ["file-text", "sheet", "download"][i],
            "",
            f,
          ),
        )
        .join(""),
    ) +
    `<section class="card padded"><div class="filters">${field("From", "from", filters.from, "date", "data-auto")}${field("To", "to", filters.to, "date", "data-auto")}
 ${
   isStudent()
     ? ""
     : filter("section", list("section"), "classes") +
       filter("department", list("department"), "departments") +
       filter(
         "student",
         D.students.map((s) => [s.id, s.name + " · " + s.roll]),
         "students",
       )
 }${filter("subject", list("subject"), "subjects")}${filter("status", ["Present", "Absent", "Pending"], "statuses")}${btn("Clear filters", "nav", "rotate-ccw", "link", "reports")}</div></section>
 <div class="duo"><section class="card padded"><h2>Subject breakdown</h2>${breakdown(rows, "subject")}</section><section class="card padded"><h2>${isStudent() ? "My attendance" : "Below " + D.minimum + "%"}</h2>${isStudent() ? `<div class="big">${pct(rate(rows))}</div><p>Target · ${D.minimum}%</p>` : risk.length ? risk.map(([s, v]) => `<div class="item">${person(s.name, s.section)}${tag(pct(v), "bad")}</div>`).join("") : empty("No alerts", "No marked records below target.", "circle-check")}</section></div>
 <section class="card"><header><h2>${filters.lesson ? "Session report" : "Attendance records"} · ${rows.length}</h2><small>Rates exclude pending marks</small></header>${recordsTable(rows)}</section>`
  );
}
function accessView() {
  const pending = D.pending.map((m) =>
    row(
      e(m.email),
      tag(m.role, "info"),
      e(m.role === "teacher" ? m.scope : byId(m.scope)?.name),
      tag("Pending"),
      btn("Cancel invite", "cancelInvite", "x", "link", m.email),
    ),
  );
  const members = D.members.map((m) =>
    row(
      person(m.name, m.email),
      tag(m.role, "info"),
      e(m.role === "teacher" ? m.scope : byId(m.scope)?.name || "Removed"),
      tag(m.active ? "Active" : "Suspended"),
      btn(
        m.active ? "Suspend" : "Restore",
        "toggle",
        m.active ? "ban" : "rotate-ccw",
        "link",
        m.account,
      ),
    ),
  );
  return (
    heading(
      "People & access",
      "Manage private invitations and account access.",
      btn("Invite member", "invite", "user-plus", "primary"),
    ) +
    `<section class="card">${table(["Member", "Role", "Scope", "Status", ""], [row(person(D.name, D.email), tag("Admin", "violet"), "All classes", tag("Active"), "You"), ...members, ...pending])}</section>
 <section class="card"><header><h2>Recent activity</h2><small>Last 30 actions · IST</small></header>${
   D.events.length
     ? table(
         ["Time", "Performed by", "Action"],
         D.events.map((r) => row(e(r.stamp), e(r.actor), e(r.action))),
       )
     : empty(
         "No activity yet",
         "Updates to this workspace will appear here.",
         "activity",
       )
 }</section>`
  );
}
function inviteView(role = "teacher") {
  if (!D.students.length)
    return show(
      "Add a student first",
      `<p>Register a student to create a class before inviting members.</p>${addStudent()}`,
    );
  show(
    "Invite member",
    `<form id="inviteForm"><label>Role${select("role", ["teacher", "student"], role, "", true)}</label>${
      role === "teacher"
        ? field("Teacher email", "email", "", "email") +
          `<label>Assigned class${select("scope", D.sections)}</label>`
        : `<label>Student account${select(
            "scope",
            D.students.map((s) => [s.id, s.name + " · " + s.email]),
          )}</label>`
    }
 <p>${role === "teacher" ? "Teachers manage attendance for this class only." : "Students see only their own records."} Share the one-time link privately. It expires after 48 hours.</p>${submit("Create invite link", "link-2")}</form>`,
  );
}
function settingsView() {
  return (
    heading("Settings", "Manage your profile and sign-in details.") +
    `<div class="duo">${isAdmin() ? `<section class="card padded"><h2>Workspace</h2><form id="prefs">${field("Institution name", "title", D.workspace, "text", 'required maxlength="70"')}${field("Low attendance threshold (%)", "minimum", D.minimum, "number", 'required min="1" max="100"')}${submit("Save changes")}</form></section>` : ""}
 <section class="card padded"><h2>Account</h2><div class="item">${person(D.name, D.email)}</div><div class="actions">${btn("Change password", "password", "key-round")}${btn("Sign out", "logout", "log-out")}</div></section></div>
 <section class="card padded"><h2>Privacy & recognition</h2><p>Enrollment stores cropped face samples in this workspace. Camera frames are processed on the server. A movement check cannot guarantee identity. Only staff can open the classroom scanner. Supervise it in person, review automatic marks and correct mistakes manually. All times use IST.</p>${isAdmin() ? btn("Delete workspace", "remove", "trash-2", "danger") : ""}</section>`
  );
}
async function gallery(id, n = 0) {
  const s = byId(id),
    data = await api("gallery", { id, page: n });
  galleryPage = n;
  show(
    s.name + " · Face samples",
    `<div class="gallery">${data.items.map((item) => `<img alt="Sample ${item.num}" src="data:image/jpeg;base64,${item.image}">`).join("")}</div><div class="actions">${n ? btn("Previous", "prev", "arrow-left", "", id) : ""}${(n + 1) * 6 < s.samples ? btn("Next", "next", "arrow-right", "", id) : ""}${btn("Delete samples", "clear", "trash-2", "danger", id)}</div>`,
  );
}
let scanner = null,
  watchdog = null,
  changed = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function stopMedia() {
  generation++;
  clearTimeout(watchdog);
  if (scanner) {
    const body = JSON.stringify({ action: "stop_scanner", ...scanner });
    scanner = null;
    fetch("/api/system", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Attendance": "1" },
      body,
      keepalive: true,
    }).catch(() => {});
  }
  media?.getTracks().forEach((t) => t.stop());
  media = null;
  const v = $("#feed");
  if (v) {
    v.pause();
    v.srcObject = null;
    v.hidden = true;
  }
}
function cameraControls(id) {
  return (
    btn(
      id ? "Open camera" : "Open classroom camera",
      "begin",
      "camera",
      "primary",
      id,
    ) + btn("Done", "dismiss")
  );
}
function cameraView(id) {
  const s = id ? byId(id) : null,
    l = D.lessons.find((r) => r.key === current);
  if (isStudent() || (id && !isAdmin())) return;
  changed = false;
  show(
    s ? "Enroll face · " + s.name : "Classroom scanner",
    `
 <div class="camInfo">${s ? person(s.name, "Roll " + s.roll + " · " + s.section) : person(l.subject, l.section + " · " + l.period)}<span id="counter">${s ? s.samples + " saved" : "10 min window"}</span></div>
 <div class="viewport"><video id="feed" muted autoplay playsinline hidden></video>
 <div id="cameraIdle">${icon("camera", 36)}<b>Camera off</b><small>Confirm permission below, then open the camera.</small></div><div class="guide" hidden></div></div>
 <div class="scanStatus" role="status">${s ? "Save 3–5 clear samples of one person. Each accepted image is saved immediately." : "Use only on a staff-controlled device in the classroom. Wait for a green Present message before the next student."}</div>
 <div id="thumbs"></div><div class="camFields">
 <label>Camera<select id="lens"><option value="user">Front / default</option><option value="environment">Rear camera</option></select></label>
 <div class="actions" id="controls">${cameraControls(id)}</div></div>
 <label class="consent"><input type="checkbox" id="consent">${s ? "I have permission to send frames to the server and save cropped samples for recognition." : "I am supervising this classroom, have permission to process faces and will review automatic marks."}</label>
 ${s ? `<label class="fallback">${icon("camera", 16)} Use phone camera or select enrollment photos<input id="photoPick" data-id="${s.id}" type="file" accept="image/*" capture="user" multiple></label>` : ""}
 <details><summary>Camera not opening?</summary><p>Open this page in Chrome, Edge or Safari. Allow the camera in site and device settings. Close other camera apps and check the lens cover. Select a different camera above, then retry.</p>${btn("Copy portal address", "copyPortal", "copy", "link")}</details>`,
    true,
  );
  listCameras();
}
async function listCameras() {
  const picker = $("#lens");
  if (!picker || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
      (x) => x.kind === "videoinput" && x.deviceId,
    );
    if (!picker.isConnected) return;
    const was = picker.value;
    while (picker.options.length > 2) picker.remove(2);
    devices.forEach((cam, i) =>
      picker.add(
        new Option(cam.label || "Camera " + (i + 1), "id:" + cam.deviceId),
      ),
    );
    if ([...picker.options].some((o) => o.value === was)) picker.value = was;
  } catch {}
}
function cameraMessage(err) {
  return (
    {
      NotAllowedError:
        "Camera permission blocked. Allow Camera for this site in your browser and device settings. If using an in-app browser, open this link in Chrome or Safari.",
      NotReadableError:
        "Camera busy or unavailable. Close other camera apps, check the privacy shutter, or select another camera.",
      AbortError: "The camera stopped while opening. Wait a moment and retry.",
      NotFoundError:
        "No camera found. Connect a webcam or open the portal on your phone.",
      OverconstrainedError:
        "The selected camera is unavailable. Try Front / default.",
    }[err.name] || err.message
  );
}
function setStatus(text, ok = false) {
  const status = $(".scanStatus");
  if (status) {
    status.textContent = text;
    status.classList.toggle("scanned", ok);
  }
}
function idle(id, msg) {
  stopMedia();
  if (!$("#feed")) return;
  $("#cameraIdle").hidden = false;
  $(".guide").hidden = true;
  $("#controls").innerHTML = cameraControls(id);
  $("#lens").disabled = false;
  if ($("#photoPick")) $("#photoPick").disabled = false;
  setStatus(msg);
  listCameras();
}
async function deadline(promise, delay, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), delay);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function getCamera(choice, live) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error(
      "This browser does not support camera access. Open this HTTPS link directly in Chrome, Edge or Safari.",
    );
  let explicit = choice.startsWith("id:");
  const prefs = explicit
    ? { deviceId: { exact: choice.slice(3) } }
    : {
        facingMode: { ideal: choice },
        width: { ideal: 960 },
        height: { ideal: 720 },
      };
  for (let tryNo = 0; tryNo < 2; tryNo++) {
    try {
      const request = navigator.mediaDevices.getUserMedia({
        video: tryNo ? true : prefs,
        audio: false,
      });
      request.then(
        (s) => {
          if (!live()) s.getTracks().forEach((t) => t.stop());
        },
        () => {},
      );
      return await deadline(
        request,
        16000,
        "No camera response. Check the permission prompt, or open this page directly in Chrome, Edge or Safari.",
      );
    } catch (err) {
      if (
        explicit ||
        tryNo ||
        !live() ||
        ![
          "NotReadableError",
          "NotFoundError",
          "AbortError",
          "OverconstrainedError",
        ].includes(err.name)
      )
        throw err;
      setStatus("Retrying with the default camera…");
      await sleep(600);
      if (!live()) throw Error("Camera cancelled.");
    }
  }
}
function imageFrame(source) {
  const w = source.videoWidth || source.width,
    h = source.videoHeight || source.height;
  if (!w || !h)
    throw Error(
      "Camera is not returning video. Choose another camera and retry.",
    );
  const canvas = document.createElement("canvas"),
    ratio = Math.min(1, 800 / Math.max(w, h));
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let max = 0,
    min = 255;
  for (let i = 0; i < pixels.length; i += 188) {
    max = Math.max(max, pixels[i + 1]);
    min = Math.min(min, pixels[i + 1]);
  }
  if (max < 11 || max - min < 5) return null;
  return canvas;
}
const jpeg = (canvas) =>
  new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(Error("Could not read this camera frame.")),
      "image/jpeg",
      0.9,
    ),
  );
function sampleFeedback(s, r) {
  if (!r.count) {
    setStatus(r.message);
    return false;
  }
  changed = true;
  s.samples = r.count;
  s.usable = r.usable;
  $("#counter").textContent = s.samples + " saved";
  const image = new Image();
  image.src = "data:image/jpeg;base64," + r.preview;
  image.alt = "Saved sample " + r.count;
  $("#thumbs").append(image);
  setStatus(
    r.usable < 3
      ? "Saved · " +
          (3 - r.usable) +
          " more needed. Change your angle slightly."
      : "Ready for attendance · " + r.count + " saved.",
    true,
  );
  return true;
}
async function uploadSamples(input) {
  const files = [...input.files].slice(0, 5);
  input.value = "";
  if (!$("#consent").checked)
    throw Error("Confirm permission before selecting photos.");
  const s = byId(input.dataset.id),
    token = ++generation;
  let n = 0;
  input.disabled = true;
  $("#controls").innerHTML = btn("Done", "dismiss");
  try {
    for (const file of files) {
      if (file.size > 16000000) throw Error("Use an image smaller than 16 MB.");
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      const canvas = imageFrame(bitmap);
      bitmap.close();
      if (token !== generation) return;
      if (!canvas)
        throw Error("The image appears blank. Try a brighter photo.");
      const frame = await jpeg(canvas);
      if (token !== generation || !$("#consent").checked) return;
      const r = await api("capture", { id: s.id }, { frame });
      if (token !== generation) return;
      if (sampleFeedback(s, r)) n++;
    }
    if (n === files.length && n > 0)
      setStatus(
        n +
          " saved. " +
          (s.usable >= 3
            ? "Ready for attendance."
            : "Capture more angles to reach 3 samples."),
        true,
      );
  } finally {
    if (token === generation) {
      input.disabled = false;
      $("#controls").innerHTML = cameraControls(s.id);
    }
  }
}
async function begin(id) {
  if (!$("#consent").checked)
    throw Error("Confirm permission first using the checkbox below.");
  const s = id ? byId(id) : null,
    video = $("#feed"),
    pick = $("#lens"),
    choice = pick.value;
  if (s && s.samples >= 100)
    throw Error(
      "Sample limit reached. Review saved samples before replacing them.",
    );
  const ticket = ++generation;
  const live = () => generation === ticket && modal.open && video.isConnected;
  $("#controls").innerHTML = btn("Stop camera", "stop", "x");
  pick.disabled = true;
  if ($("#photoPick")) $("#photoPick").disabled = true;
  let count = 0,
    lastTime = -1,
    stale = 0;
  const target = s ? Math.min(5, 100 - s.samples) : 0;
  try {
    setStatus("Opening camera… Allow access if prompted.");
    const stream = await getCamera(choice, live);
    if (!live()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    media = stream;
    video.muted = true;
    video.playsInline = true;
    video.hidden = false;
    video.srcObject = stream;
    video.classList.toggle("unmirror", choice === "environment");
    const track = stream.getVideoTracks()[0];
    track.onended = () => {
      if (live())
        idle(id, "Camera disconnected. Please reconnect or switch cameras.");
    };
    await deadline(
      video.play(),
      6500,
      "The camera did not start. Check other apps or switch the camera.",
    );
    if (!live()) return;
    listCameras();
    let start = performance.now();
    while (
      live() &&
      (video.readyState < 2 || !video.videoWidth || !imageFrame(video))
    ) {
      if (performance.now() - start > 5000)
        throw Error(
          "Blank camera feed. Uncover the lens, add light, or choose a different camera.",
        );
      setStatus("Waiting for a visible camera frame…");
      await sleep(180);
    }
    if (!live()) return;
    $("#cameraIdle").hidden = true;
    $(".guide").hidden = false;
    const until = performance.now() + (s ? 120000 : 600000);
    watchdog = setTimeout(
      () => {
        if (live()) idle(id, "Camera window ended. Start again if needed.");
      },
      s ? 120000 : 600000,
    );
    if (!s) {
      setStatus("Preparing enrolled students for this class…");
      const opened = await api("open_scanner", {
        lesson: current,
        supervised: true,
      });
      if (!live()) {
        await api("stop_scanner", { lesson: current, token: opened.token });
        return;
      }
      scanner = { lesson: current, token: opened.token };
      setStatus(
        opened.ready + " of " + opened.total + " enrolled. One face at a time.",
      );
      await sleep(950);
    }
    while (live() && performance.now() < until) {
      const canvas = imageFrame(video);
      if (!canvas || lastTime === video.currentTime) {
        if (!stale) stale = performance.now();
        if (performance.now() - stale > 4500)
          throw Error(
            "Blank or frozen camera feed. Close other video apps and select a different camera.",
          );
        setStatus("Waiting for video. Check the lens and lighting.");
        await sleep(250);
        continue;
      }
      lastTime = video.currentTime;
      stale = 0;
      const frame = await jpeg(canvas);
      if (!live()) return;
      if (!s)
        $("#counter").textContent =
          Math.ceil((until - performance.now()) / 60000) + " min left";
      const result = await api(
        s ? "capture" : "recognize",
        s ? { id } : scanner,
        { frame },
      );
      if (!live()) return;
      if (s) {
        if (sampleFeedback(s, result)) count++;
        if (count >= target) {
          idle(id, "");
          setStatus(
            "Saved " + count + " samples. Ready for classroom attendance.",
            true,
          );
          $("#controls").innerHTML =
            btn("View samples", "gallery", "camera", "", s.id) +
            btn("Done", "dismiss", "check", "primary");
          await refresh();
          return;
        }
      } else {
        let msg = result.message;
        if (video.classList.contains("unmirror"))
          msg = msg.replace(/left|right/g, (t) =>
            t === "left" ? "right" : "left",
          );
        setStatus(msg, !!result.match);
        if (result.match) {
          changed = true;
          await refresh();
          await sleep(1700);
        }
      }
      await sleep(s ? 700 : 470);
    }
    if (live()) idle(id, "Time window ended. Start again if needed.");
  } catch (err) {
    if (live()) idle(id, cameraMessage(err));
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && media) {
    idle(
      $("#photoPick")?.dataset.id || "",
      "Paused while the page was hidden. Start the camera again.",
    );
  }
});
window.addEventListener("pagehide", stopMedia);

function courseView() {
  const library = [...D.courses];
  for (const s of D.students)
    if (!library.some((c) => c.section === s.section))
      library.push({ ...s, subjects: [] });
  return (
    heading(
      "Courses & classes",
      "Set up course details once, then select the class when adding students.",
      btn("Add course", "course", "plus", "primary"),
    ) +
    `<section class="card">${
      library.length
        ? table(
            [
              "Course",
              "Section",
              "Year & semester",
              "Subjects",
              "Students",
              "",
            ],
            library.map((c) =>
              row(
                person(c.course, c.department),
                e(c.section),
                e(c.year + " · " + c.semester),
                e(c.subjects.join(", ") || "—"),
                D.students.filter((s) => s.section === c.section).length,
                btn("Edit", "course", "pencil", "link", c.section),
              ),
            ),
          )
        : empty(
            "Add your first course",
            "Give each class a unique section name, such as BCA 2026 A.",
            "book-open",
          )
    }</section>`
  );
}
function courseForm(key) {
  const c =
    D.courses.find((c) => c.section === key) ||
    D.students.find((s) => s.section === key) ||
    {};
  show(
    key ? "Edit course" : "Add course",
    `<form id="courseForm">
 <div class="grid">${field("Course name", "course", c.course, "text", 'required placeholder="BCA"')}${field("Class / section", "section", c.section, "text", 'required placeholder="BCA 2026 A" ' + (key ? "readonly" : ""))}
 ${field("Department", "department", c.department)}${field("Year", "year", c.year)}${field("Semester", "semester", c.semester)}</div>
 ${field("Subjects, separated by commas", "subjects", (c.subjects || []).join(", "), "text", 'required placeholder="Networks, Data Structures"')}
 <p>Use a unique section for each cohort. Changes update the academic details for all students in this section.</p>
 ${submit("Save course")}</form>`,
    true,
  );
}
function applyClass(name) {
  const item =
    D.courses.find((c) => c.section === name) ||
    D.students.find((s) => s.section === name);
  const form = $("#studentForm");
  if (form && item) {
    for (const k of ["course", "department", "semester", "year"])
      form.elements[k].value = item[k] || "";
  }
  const list = $("#subjects");
  if (list)
    list.innerHTML = uniq([
      ...(item?.subjects || []),
      ...D.lessons.filter((l) => l.section === name).map((l) => l.subject),
    ])
      .map((t) => opt(t, t, ""))
      .join("");
}

async function save(action, data, msg) {
  await api(action, data);
  await refresh();
  closeModal();
  toast(msg);
}
async function action(a, id, el) {
  switch (a) {
    case "copyPortal":
      await navigator.clipboard.writeText(location.origin + "/" + D.role);
      el.textContent = "Address copied";
      return;
    case "course":
      return courseForm(id);
    case "menu":
      return $(".layout").classList.toggle("open");
    case "nav":
      closeModal();
      return go(id);
    case "refresh":
      return refresh();
    case "dismiss":
    case "stop": {
      closeModal();
      return;
    }
    case "login":
      return authView("login");
    case "recover":
      return authView("recover");
    case "eye": {
      const input = $(".password input");
      input.type = input.type === "text" ? "password" : "text";
      el.innerHTML = icon(input.type === "text" ? "eye-off" : "eye");
      return;
    }
    case "logout":
      await api("logout");
      location.replace("/");
      return;
    case "copy": {
      const input = $("#secret");
      input.select();
      await navigator.clipboard.writeText(input.value);
      el.textContent = "Copied";
      return;
    }
    case "help":
      return show(
        "Portal guide",
        isStudent()
          ? "<p>Open My attendance for your own register. Use Reports to filter dates and download a copy. Ask your teacher about corrections.</p>"
          : "<h3>1. Prepare the class</h3><p>The admin saves courses and sections, then adds students and enrolls faces. Invite members under People & access. Send each link privately to its intended recipient.</p><h3>2. Take attendance</h3><p>Start a subject and period in Attendance. For today, use Classroom scanner on a supervised staff device. Each enrolled student comes to the camera and follows a head-turn prompt. A verified match marks Present automatically. Admins enroll faces under Students → Enroll face. Use manual attendance for exceptions.</p><h3>3. Review</h3><p>Close the session to mark remaining students absent. The admin can reopen it for corrections. Reports include only recorded marks in percentages.</p>",
      );
    case "newSession":
      return newLesson();
    case "session":
      return go("attendance", id);
    case "lessonReport":
      filters = { lesson: current };
      page = "reports";
      return shell();
    case "closeSession":
      if (confirm("Close this session and mark all remaining students absent?"))
        await save("close", { lesson: current }, "Session closed.");
      return;
    case "reopen":
      return save("reopen", { lesson: current }, "Session reopened.");
    case "mark": {
      const [i, value] = id.split("|"),
        r = D.records.find((r) => r.id === Number(i) && r.lesson === current);
      if (!r) throw Error("Refresh the session and try again.");
      if (value === r.status) return;
      if (
        r.status !== "Pending" &&
        !confirm("Change " + r.name + " to " + value + "?")
      )
        return;
      return save(
        "mark",
        {
          id: i,
          lesson: current,
          status: value,
          version: r.version,
        },
        "Attendance updated.",
      );
    }
    case "profile":
      return show("Student profile", profile(byId(id)), true);
    case "edit":
      return editStudent(byId(id));
    case "delete":
      if (
        confirm(
          "Remove this student and their samples? Previous attendance will remain.",
        )
      )
        await save(
          "delete",
          { id, version: byId(id).version },
          "Student removed.",
        );
      return;
    case "gallery":
      return gallery(id);
    case "next":
      return gallery(id, galleryPage + 1);
    case "prev":
      return gallery(id, galleryPage - 1);
    case "clear":
      if (confirm("Delete all face samples for this student?"))
        await save("clear", { id }, "Samples deleted.");
      return;
    case "scan":
      return cameraView("");
    case "enroll":
      return cameraView(id);
    case "begin":
      begin(id).catch(warn);
      return;
    case "export": {
      if (!reportRows().length) throw Error("No matching rows to export.");
      const blob = await api("export", { ...filters, format: id }),
        link = document.createElement("a");
      link.download = "FaceAttend-" + D.day + "." + id;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      return;
    }
    case "invite":
      return inviteView();
    case "toggle":
      if (confirm("Change access for this member?"))
        await save("toggle", { account: id }, "Access updated.");
      return;
    case "cancelInvite":
      return save("cancel", { email: id }, "Invitation cancelled.");
    case "import":
      return show(
        "Import daily records",
        `<form id="importForm"><p>Use your original seven-column CSV in this order: ID, roll, name, department, date, time, status. Use DD/MM/YYYY and HH:MM:SS. Duplicate rows cancel the entire import.</p><input type="file" name="csv" accept=".csv" required>${submit("Import CSV", "upload")}</form>`,
      );
    case "legacy": {
      const r = D.records[Number(id)];
      return show(
        "Correct daily record",
        `<form id="daily" data-id="${id}"><p>${e(r.name)} · ${pretty(r.date)}</p><label>Status${select("status", ["Present", "Absent"], r.status)}</label>${submit("Save correction")}</form>`,
      );
    }
    case "password":
      return show(
        "Change password",
        `<form id="passwordForm">${field("Current password", "current", "", "password")}${field("New password", "password", "", "password", 'required minlength="10" maxlength="128"')}<p>You will be signed out on all devices and get a new recovery key.</p>${submit("Update password")}</form>`,
      );
    case "remove":
      return show(
        "Delete entire workspace",
        `<form id="deleteForm"><p>Permanently deletes all members, students, samples and attendance for this workspace. Export your reports before continuing.</p>${field("Confirm password", "password", "", "password")}${submit("Delete permanently", "trash-2")}</form>`,
      );
  }
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b) return;
  if (["dismiss", "stop", "menu", "nav", "copy"].includes(b.dataset.act)) {
    action(b.dataset.act, b.dataset.id, b).catch(warn);
    return;
  }
  run(() => action(b.dataset.act, b.dataset.id, b), b);
});
document.addEventListener("input", (ev) => {
  if (ev.target.id === "search") {
    search = ev.target.value;
    const pos = ev.target.selectionStart;
    shell();
    $("#search").focus();
    $("#search").setSelectionRange(pos, pos);
  }
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.id === "photoPick") {
    uploadSamples(t).catch(warn);
    return;
  }
  if (t.name === "preset" && t.value) {
    $("#studentForm").elements.section.value = t.value;
    applyClass(t.value);
    return;
  }
  if (t.name === "section") {
    applyClass(t.value);
    return;
  }
  if (t.id === "consent" && !t.checked) {
    stopMedia();
    closeModal();
    return;
  }
  if (!t.hasAttribute("data-auto")) return;
  if (t.name === "role") return inviteView(t.value);
  if (t.name === "class") studentClass = t.value;
  else filters[t.name] = t.value;
  shell();
});
document.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = ev.target,
    values = Object.fromEntries(new FormData(form)),
    id = form.dataset.id;
  run(async () => {
    switch (form.getAttribute("id")) {
      case "auth": {
        const r = await api(
          mode,
          mode === "register" ? { ...values, invite } : values,
        );
        if (r.code) {
          invite = null;
          authView("login");
          recovery(r.code);
          return;
        }
        await refresh();
        return;
      }
      case "courseForm":
        return save("course", values, "Course saved.");
      case "studentForm": {
        await api(id ? "update" : "add", {
          ...values,
          version: id ? byId(id).version : undefined,
        });
        search = studentClass = "";
        await refresh();
        closeModal();
        if (!id) {
          show(
            "Student saved",
            person(values.name, values.section + " · " + values.roll) +
              `<p>Save at least 3 face samples to enable automatic classroom attendance. Enrollment does not mark attendance.</p><div class="actions">${btn("Enroll face", "enroll", "scan-face", "primary", Number(values.id))}${btn("Later", "dismiss")}</div>`,
          );
        } else toast("Student saved.");
        return;
      }
      case "lessonForm": {
        const r = await api("lesson", values);
        D = await api("dashboard");
        closeModal();
        go("attendance", r.key);
        return;
      }
      case "prefs":
        return save("settings", values, "Settings saved.");
      case "daily": {
        const r = D.records[Number(id)];
        return save(
          "attendance",
          { ...r, original: r, ...values },
          "Daily record updated.",
        );
      }
      case "inviteForm": {
        const result = await api("invite", values);
        show(
          "Invitation ready",
          `<p>Send this one-time link privately to <b>${e(result.email)}</b>. It expires in 48 hours. No email has been sent.</p><input id="secret" readonly value="${e(location.origin)}/#invite=${e(result.token)}"><div class="actions">${btn("Copy link", "copy", "copy", "primary")}${btn("Done", "dismiss")}</div>`,
        );
        await refresh();
        return;
      }
      case "importForm": {
        const result = await api("import", {}, values);
        await refresh();
        closeModal();
        toast(result.count + " imported.");
        return;
      }
      case "passwordForm": {
        const result = await api("password", values);
        D = null;
        authView();
        recovery(result.code);
        return;
      }
      case "deleteForm":
        if (
          confirm(
            "Permanently erase this entire workspace including all linked accounts?",
          )
        ) {
          await api("remove_account", values);
          location.replace("/");
        }
        return;
    }
  }, ev.submitter);
});
if (invite) authView("register");
else
  refresh().catch((err) => {
    authView();
    if (err.message !== "Please log in.") warn(err);
  });
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#invite=")) location.reload();
});
