const $ = (id) => document.getElementById(id);
const auth = $("auth"),
  details = $("details"),
  entry = $("entry");
let authMode = "login",
  students = [],
  records = [],
  selected = null,
  original = null,
  active = "login",
  page = 0,
  timer;
function notify(text) {
  clearTimeout(timer);
  $("notice").hidden = false;
  $("notice").textContent = text;
  timer = setTimeout(() => ($("notice").hidden = true), 4800);
}
function element(parent, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}
async function api(action, params = {}, upload) {
  const headers = { "X-Attendance": "1" };
  let body;
  if (upload) {
    body = new FormData();
    for (const [k, v] of Object.entries({ action, ...params, ...upload }))
      body.append(k, v);
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ action, ...params });
  }
  const r = await fetch("/api/system", { method: "POST", headers, body });
  const data = await r.json().catch(() => ({
    error: "Server error (" + r.status + "). Please try again.",
  }));
  if (r.status === 401 && active !== "login") location.replace("/");
  if (!r.ok || data.error) throw Error(data.error || "Request failed.");
  return data;
}
window.addEventListener("unhandledrejection", (e) => {
  notify(e.reason.message || "Check your connection.");
});
function switchAuth(mode) {
  authMode = mode;
  auth.reset();
  $("error").textContent = "";
  const login = mode === "login",
    register = mode === "register";
  $("full").hidden = !(auth.elements.name.required = register);
  $("key").hidden = !(auth.elements.code.required = mode === "recover");
  auth.elements.password.type = "password";
  auth.elements.password.autocomplete = login
    ? "current-password"
    : "new-password";
  $("welcome").textContent = login
    ? "Welcome Back"
    : register
      ? "Create New Account"
      : "Enter your new password and recovery key";
  auth.querySelector("h1").textContent = $("submit").textContent = login
    ? "LOGIN"
    : register
      ? "REGISTER"
      : "RESET PASSWORD";
  $("register").textContent = login ? "Create New Account" : "Back to Login";
  $("forgot").hidden = !login;
}
$("show").onchange = () =>
  (auth.elements.password.type = $("show").checked ? "text" : "password");
$("register").onclick = () =>
  switchAuth(authMode === "login" ? "register" : "login");
$("forgot").onclick = () => switchAuth("recover");
$("saved").onclick = () => {
  $("recovery").close();
  $("recovery").querySelector("input").value = "";
};
auth.onsubmit = async (e) => {
  e.preventDefault();
  $("submit").disabled = true;
  $("error").textContent = "";
  try {
    const res = await api(authMode, Object.fromEntries(new FormData(auth)));
    switchAuth("login");
    if (res.code) {
      $("recovery").querySelector("input").value = res.code;
      $("recovery").showModal();
    } else go("home");
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    $("submit").disabled = false;
  }
};
async function go(id) {
  stopCamera();
  active = id;
  $("notice").hidden = true;
  for (const m of document.querySelectorAll("main")) m.hidden = m.id !== id;
  document.querySelector(".back").hidden = ["home", "login"].includes(id);
  window.scrollTo(0, 0);
  if (id === "student") {
    details.reset();
    $("query").value = "";
    await loadStudents();
  }
  if (id === "attendance") {
    entry.reset();
    $("filter").value = "";
    await loadRecords();
  }
  if (id === "photos") {
    page = 0;
    await loadPhotos();
  }
  if (id === "train" || id === "face") {
    const data = await api("students");
    const count = data.items.reduce((a, b) => a + b.samples, 0);
    $("training").textContent =
      (data.trained
        ? "Status : Training Completed"
        : "Status : Waiting to Start Training") +
      " · " +
      count +
      " samples";
    $("status").textContent = data.trained
      ? "System Ready"
      : "Take photo samples and run Train Data first.";
    $("start").disabled = !data.trained;
  }
}
document
  .querySelectorAll("[data-page]")
  .forEach((b) => (b.onclick = () => go(b.dataset.page)));
$("account").onclick = () => {
  $("removeAccount").reset();
  $("removeError").textContent = "";
  $("manage").showModal();
};
$("cancelRemoval").onclick = () => $("manage").close();
$("removeAccount").onsubmit = async (e) => {
  e.preventDefault();
  if (!confirm("Permanently delete your account and all records?")) return;
  try {
    await api("remove_account", { password: e.target.elements.password.value });
    location.replace("/");
  } catch (err) {
    $("removeError").textContent = err.message;
  }
};
$("exit").onclick = async () => {
  if (confirm("Are you sure you want to exit?")) {
    await api("logout");
    location.replace("/");
  }
};
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    !document.querySelector("dialog[open]") &&
    !["home", "login"].includes(active)
  )
    go("home");
});

const courses = {
  department: [
    "Department",
    [
      "Paramedical",
      "Information Technology",
      "Agriculture",
      "Pharmacy",
      "Management",
      "Science",
    ],
  ],
  course: [
    "Course",
    [
      "B.Tech",
      "M.Tech",
      "BCA",
      "MCA",
      "BBA",
      "MBA",
      "B.Pharmacy",
      "Bsc",
      "Msc",
    ],
  ],
  year: ["Year", ["1st Year", "2nd Year", "3rd Year", "4th Year"]],
  semester: [
    "Semester",
    Array.from({ length: 8 }, (_, i) => "Semester-" + (i + 1)),
  ],
};
const personal = {
  id: ["Student ID", "text"],
  name: ["Student Name", "text"],
  dob: ["DOB", "date"],
  roll: ["Roll Number", "text"],
  gender: ["Gender", ["Male", "Female", "Other"]],
  email: ["Email", "email"],
  address: ["Address", "text"],
  phone: ["Phone Number", "tel"],
};
const attendance = {
  id: ["Attendance ID", "text"],
  roll: ["Roll No.", "text"],
  name: ["Name", "text"],
  department: ["Department", "text"],
  time: ["Time", "time"],
  date: ["Date", "date"],
  status: ["Attendance Status", ["Present", "Absent"]],
};
function fields(where, spec) {
  for (const [name, [title, type]] of Object.entries(spec)) {
    const label = element($(where), "label", title);
    const input = element(label, Array.isArray(type) ? "select" : "input", "");
    if (Array.isArray(type)) {
      input.add(new Option("Select " + title, ""));
      for (const s of type) input.add(new Option(s, s));
    } else input.type = type;
    input.name = name;
    input.required = name !== "address";
    if (name === "phone") {
      input.pattern = "[0-9]{10}";
      input.title = "Ten digits";
      input.maxLength = 10;
    }
    if (name === "id") {
      input.pattern = "[0-9]{1,9}";
      input.inputMode = "numeric";
      input.title = "Positive number, up to nine digits";
    }
    if (name === "time") input.step = 1;
    if (name === "roll") input.maxLength = 20;
  }
}
fields("course", courses);
fields("personal", personal);
fields("attFields", attendance);
function fill(form, row) {
  for (const input of form.elements)
    if (input.name) input.value = row[input.name] ?? "";
}
function table(id, cols, items, pick) {
  const el = $(id);
  el.replaceChildren();
  const tr = el.createTHead().insertRow();
  for (const col of Object.values(cols)) element(tr, "th", col[0]);
  const body = el.createTBody();
  for (const row of items) {
    const line = body.insertRow();
    line.tabIndex = 0;
    for (const name of Object.keys(cols)) {
      let value = row[name];
      if (name === "samples") value = value ? "Yes (" + value + ")" : "No";
      if (name === "date") value = value.split("-").reverse().join("/");
      line.insertCell().textContent = value;
    }
    line.onclick = () => {
      el.querySelector(".selected")?.classList.remove("selected");
      line.classList.add("selected");
      pick(row);
    };
    line.onkeydown = (e) => {
      if (e.key === "Enter") line.click();
    };
  }
}
function selectStudent(s) {
  selected = s;
  if (s) fill(details, s);
  details.elements.id.readOnly = !!s;
  $("saveStudent").disabled = !!s;
  for (const id of ["updateStudent", "delete", "take"]) $(id).disabled = !s;
  $("sampleState").textContent = s?.samples
    ? "Photo Sample: Yes (" + s.samples + "/100)"
    : "No Photo Sample";
  if (!s) $("roster").querySelector(".selected")?.classList.remove("selected");
}
function displayStudents() {
  const items = students.filter((s) =>
    String(s[$("by").value])
      .toLowerCase()
      .includes($("query").value.trim().toLowerCase()),
  );
  table(
    "roster",
    {
      id: personal.id,
      roll: personal.roll,
      ...personal,
      ...courses,
      samples: ["Photo Sample Status"],
    },
    items,
    selectStudent,
  );
  $("studentCount").textContent =
    items.length +
    " students · Select a row to update, delete or take photo samples.";
}
async function loadStudents(id) {
  students = (await api("students")).items;
  displayStudents();
  if (id) selectStudent(students.find((s) => s.id === Number(id)));
}
$("query").oninput = $("by").onchange = displayStudents;
$("all").onclick = () => {
  $("query").value = "";
  details.reset();
  return loadStudents();
};
details.onreset = () => selectStudent(null);
details.onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(details));
  await api(selected ? "update" : "add", {
    ...data,
    version: selected?.version,
  });
  $("query").value = "";
  await loadStudents(data.id);
  notify("Student details saved. You can now take photo samples.");
};
$("delete").onclick = async () => {
  if (
    !selected ||
    !confirm(
      "Delete " +
        selected.name +
        " and their face samples? Past attendance records will remain.",
    )
  )
    return;
  await api("delete", { id: selected.id });
  details.reset();
  await loadStudents();
  notify("Student deleted.");
};

function displayRecords() {
  const q = $("filter").value.toLowerCase().trim();
  const rows = records.filter((r) =>
    Object.values(r).join(" ").toLowerCase().includes(q),
  );
  table("history", attendance, rows, (r) => {
    original = r;
    fill(entry, r);
    $("change").textContent = "Update";
  });
  $("recordCount").textContent = rows.length + " attendance records";
}
async function loadRecords() {
  records = (await api("records")).items;
  displayRecords();
}
$("refresh").onclick = () => {
  entry.reset();
  return loadRecords();
};
$("filter").oninput = displayRecords;
entry.onreset = () => {
  original = null;
  $("change").textContent = "Save";
  $("history").querySelector(".selected")?.classList.remove("selected");
};
entry.onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(entry));
  if (data.time.length === 5) data.time += ":00";
  await api("attendance", { ...data, original });
  entry.reset();
  await loadRecords();
  notify("Attendance saved.");
};
$("import").onclick = () => $("csv").click();
$("csv").onchange = async () => {
  const csv = $("csv").files[0];
  if (!csv) return;
  $("csv").value = "";
  const result = await api("import", {}, { csv });
  entry.reset();
  await loadRecords();
  notify(result.count + " records imported.");
};
$("export").onclick = () => {
  if (!records.length) return notify("No attendance records to export.");
  const quote = (s) =>
    '"' +
    (/^[=+@\-\t\r]/.test(s) ? "'" : "") +
    String(s).replaceAll('"', '""') +
    '"';
  const lines = records.map((r) =>
    [
      r.id,
      r.roll,
      r.name,
      r.department,
      r.date.split("-").reverse().join("/"),
      r.time,
      r.status,
    ]
      .map(quote)
      .join(","),
  );
  const a = document.createElement("a");
  a.download = "attendance.csv";
  a.href = URL.createObjectURL(
    new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$("build").onclick = async () => {
  $("build").disabled = true;
  $("training").textContent = "Status : Training Started...";
  try {
    const r = await api("train");
    $("training").textContent =
      "Status : Training Completed Successfully · " +
      r.count +
      " samples · " +
      r.students +
      " students";
  } catch (e) {
    $("training").textContent = e.message;
  } finally {
    $("build").disabled = false;
  }
};
async function loadPhotos() {
  students = (await api("students")).items.filter((s) => s.samples);
  $("person").replaceChildren();
  for (const s of students)
    $("person").add(
      new Option(s.id + " · " + s.name + " (" + s.samples + ")", s.id),
    );
  await gallery();
}
async function gallery() {
  const id = $("person").value;
  const student = students.find((s) => s.id === Number(id));
  const pages = Math.ceil((student?.samples || 0) / 6);
  $("clear").disabled = !student;
  $("prev").disabled = !page;
  $("next").disabled = page + 1 >= pages;
  $("page").textContent = student
    ? page + 1 + " / " + pages
    : "No photos saved";
  $("gallery").replaceChildren();
  if (!student) return;
  const data = await api("gallery", { id, page });
  $("gallery").replaceChildren();
  for (const item of data.items) {
    const fig = element($("gallery"), "figure", "");
    const img = element(fig, "img", "");
    img.alt = "Sample " + item.num;
    img.src = "data:image/jpeg;base64," + item.image;
    element(fig, "figcaption", "user." + id + "." + item.num + ".jpg");
  }
}
$("person").onchange = () => {
  page = 0;
  return gallery();
};
$("next").onclick = () => {
  page++;
  return gallery();
};
$("prev").onclick = () => {
  page--;
  return gallery();
};
$("clear").onclick = async () => {
  if (
    confirm(
      "Delete this student’s saved face samples? Train Data again before scanning.",
    )
  ) {
    await api("clear", { id: $("person").value });
    page = 0;
    await loadPhotos();
  }
};

let stream = null,
  run = 0;
function stopCamera() {
  ++run;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  for (const id of ["camera", "sample"]) {
    $(id).srcObject = null;
    $(id).hidden = true;
  }
  $("preview").hidden = false;
  $("begin").disabled = false;
  $("begin").textContent = "Start capture";
  $("start").textContent = "START FACE RECOGNITION";
  $("consent").checked = $("agree").checked = false;
}
$("take").onclick = () => {
  if (!selected) return;
  $("selected").textContent = selected.id + " · " + selected.name;
  $("progress").textContent =
    selected.samples +
    " / 100 saved. Face the camera in good light. Choose Done to stop early.";
  $("capture").showModal();
};
$("done").onclick = () => $("capture").close();
$("capture").onclose = async () => {
  stopCamera();
  if (selected) await loadStudents(selected.id);
};
async function camera(enroll) {
  const status = $(enroll ? "progress" : "status"),
    video = $(enroll ? "sample" : "camera"),
    agree = $(enroll ? "agree" : "consent");
  if (stream) {
    stopCamera();
    status.textContent = "Camera stopped.";
    return;
  }
  if (!agree.checked) {
    status.textContent =
      "Please confirm permission before starting the camera.";
    return;
  }
  const token = ++run;
  const current = () => token === run;
  const id = selected?.id;
  const button = $(enroll ? "begin" : "start");
  button.disabled = true;
  try {
    status.textContent = "Opening camera…";
    const media = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: "user",
      },
    });
    if (!current()) {
      media.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = media;
    video.srcObject = stream;
    video.hidden = false;
    if (!enroll) $("preview").hidden = true;
    await video.play();
    if (!current()) return;
    button.textContent = enroll ? "Pause" : "STOP FACE RECOGNITION";
    button.disabled = false;
    status.textContent = "Camera Started";
    const canvas = document.createElement("canvas");
    const ratio = Math.min(
      1,
      640 / Math.max(video.videoWidth, video.videoHeight),
    );
    canvas.width = Math.round(video.videoWidth * ratio);
    canvas.height = Math.round(video.videoHeight * ratio);
    const ctx = canvas.getContext("2d");
    while (current()) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.92),
      );
      if (!current()) return;
      const res = await api(
        enroll ? "capture" : "recognize",
        enroll ? { id } : {},
        { frame },
      );
      if (!current()) return;
      status.textContent =
        res.message ||
        res.count + " / 100 saved. Turn your head slightly or choose Done.";
      if (res.count === 100 || res.match) {
        stopCamera();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, enroll ? 250 : 900));
    }
  } catch (error) {
    if (current()) {
      stopCamera();
      status.textContent =
        error.name === "NotAllowedError"
          ? "Camera permission denied. Allow it in the browser and try again."
          : error.message;
    }
  } finally {
    if (current()) button.disabled = false;
  }
}
$("begin").onclick = () => camera(true);
$("start").onclick = () => camera(false);
$("agree").onchange = $("consent").onchange = (e) => {
  if (!e.target.checked) stopCamera();
};
window.addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
});
document.addEventListener("keydown", (e) => {
  if (stream && e.key.toLowerCase() === "q") stopCamera();
});

let previous = "";
function reply(msg) {
  const q = msg.toLowerCase();
  const rules = [
    [
      /wrong (name|id)|mismatch|someone else/,
      "Check the student ID in Photos. Delete mislabeled samples, take clear new ones and run Train Data again. Correct any wrong entry in Attendance.",
    ],
    [
      /camera|webcam|detect|multiple face/,
      "Allow camera access in the browser. Close other camera apps, use bright front lighting and show only one face.",
    ],
    [
      /csv|attendance/,
      "Open Attendance and select Refresh. Each student has one entry per day. Click the row to update it. Import csv accepts ID, roll, name, department, date, time and Present or Absent.",
    ],
    [
      /train|classifier|model|unknown|recogn|opencv|haar/,
      "Take several clear photo samples in Student Details, then open Train Data and press TRAIN DATA. Retrain after changing photos. Use Face Detection to start the camera.",
    ],
    [
      /student|photo|image|data|id|face/,
      "Save a student with a unique ID, roll number and email. Select the student, choose Take Photo Sample and get permission. Choose Done, then check Photos.",
    ],
    [
      /password|login|register/,
      "Use Create New Account and save the recovery key. Use Forgot Password with that key to reset your password.",
    ],
    [
      /hello|hi\b/,
      "Hello! Ask me about registration, the camera, training or attendance.",
    ],
  ];
  if (previous && /still|same problem|not solved/.test(q))
    return (
      previous +
      " If the problem continues, check that you signed in with the same email on both devices."
    );
  previous =
    rules.find(([pattern]) => pattern.test(q))?.[1] ||
    "I answer questions about the Face Recognition Attendance System. Try asking about photo samples, training or attendance.";
  return previous;
}
$("chat").onsubmit = (e) => {
  e.preventDefault();
  const input = $("chat").querySelector("input");
  if (!input.value.trim()) return;
  element($("messages"), "p", "You: " + input.value);
  element($("messages"), "p", "Bot: " + reply(input.value));
  input.value = "";
  $("messages").scrollTop = $("messages").scrollHeight;
};
api("session")
  .then(() => go("home"))
  .catch((e) => {
    if (e.message !== "Please log in.") $("error").textContent = e.message;
  });
