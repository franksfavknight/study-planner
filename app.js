import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence, browserSessionPersistence,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, serverTimestamp,
  collection, addDoc, updateDoc, deleteDoc, query, where, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBR4jKkh5hxI7GUVhWi3CyF_sJZNPQf6bo",
  authDomain: "study-planner-86519.firebaseapp.com",
  projectId: "study-planner-86519",
  storageBucket: "study-planner-86519.firebasestorage.app",
  messagingSenderId: "1018465591088",
  appId: "1:101846559108:web:6a9225fe8bac0b024972f5",
  measurementId: "G-RJTCPQ2K6C"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);

let mode = "login";
let currentUser = null;
let stopListening = null;
let logs = [];
let tasks = [];
let stopTaskListening = null;
let editingTaskId = null;
let editingId = null;
let running = false;
let startedAt = 0;
let elapsedMs = 0;
let tick = null;

function message(id, text, type = "") {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = `status ${type}`.trim();
}
function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function safe(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}
function durationText(total) {
  const h = Math.floor(total / 60), m = total % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
function setMode(next) {
  mode = next;
  const login = mode === "login";
  $("formEyebrow").textContent = login ? "WELCOME BACK" : "GET STARTED";
  $("formTitle").textContent = login ? "Sign in" : "Create account";
  $("formSubtitle").textContent = login ? "Sign in to continue to your study space." : "Create your personal Study Planner account.";
  $("submitButton").textContent = login ? "Sign in" : "Create account";
  $("switchPrompt").textContent = login ? "Don't have an account?" : "Already have an account?";
  $("switchMode").textContent = login ? "Create account" : "Sign in";
  $("rememberRow").hidden = !login;
  $("forgotPassword").hidden = !login;
  message("statusMessage", "");
}
$("switchMode").addEventListener("click", () => setMode(mode === "login" ? "register" : "login"));
$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  message("statusMessage", "");
  const email = $("email").value.trim(), password = $("password").value;
  $("submitButton").disabled = true;
  try {
    if (mode === "register") {
      await setPersistence(auth, browserLocalPersistence);
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await setPersistence(auth, $("rememberMe").checked ? browserLocalPersistence : browserSessionPersistence);
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    const known = {
      "auth/invalid-credential":"Email or password is incorrect.",
      "auth/email-already-in-use":"An account already exists for this email.",
      "auth/weak-password":"Use a password with at least 6 characters.",
      "auth/invalid-email":"Enter a valid email address.",
      "auth/too-many-requests":"Too many attempts. Please wait and try again."
    };
    message("statusMessage", known[error.code] || `${error.code || "Error"}: ${error.message}`);
  } finally {
    $("submitButton").disabled = false;
  }
});
$("forgotPassword").addEventListener("click", async () => {
  const email = $("email").value.trim();
  if (!email) return message("statusMessage", "Enter your email address first.");
  try {
    await sendPasswordResetEmail(auth, email);
    message("statusMessage", "Password reset email sent if the account exists.", "success");
  } catch (error) { message("statusMessage", error.message); }
});
$("logoutButton").addEventListener("click", () => signOut(auth));

async function ensureProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const data = { uid:user.uid, email:user.email || "", lastLoginAt:serverTimestamp(), updatedAt:serverTimestamp() };
  if (!snap.exists()) data.createdAt = serverTimestamp();
  await setDoc(ref, data, { merge:true });
}
function formatDate(value) {
  if (!value) return "—";
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"});
}
// Stable subject palette: the same subject always receives the same colour.
const SUBJECT_PALETTE = ["#3975D7", "#16A085", "#E69A36", "#9565C5", "#D65D78", "#2799B5", "#7B9B3A", "#C16B35", "#6875C8", "#B05A9B"];
function subjectColor(subject) {
  const value = String(subject || "Unspecified").trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = ((hash * 31) + value.charCodeAt(i)) | 0;
  return SUBJECT_PALETTE[Math.abs(hash) % SUBJECT_PALETTE.length];
}
function subjectStyle(subject) { return `--subject-color:${subjectColor(subject)}`; }
function formatTaskDate(value) {
  if (!value) return "No date";
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
}

function renderDashboard(total) {
  const today = localDate();
  const start = new Date();
  start.setHours(0,0,0,0);
  start.setDate(start.getDate() - 6);
  const weekStart = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,"0")}-${String(start.getDate()).padStart(2,"0")}`;
  const minutesFor = items => items.reduce((sum, x) => sum + Math.max(0, Number(x.durationMinutes) || 0), 0);
  const todayMinutes = minutesFor(logs.filter(x => x.date === today));
  const weekLogs = logs.filter(x => x.date >= weekStart && x.date <= today);
  const weekMinutes = minutesFor(weekLogs);
  $("todayTime").textContent = durationText(todayMinutes);
  $("weekTime").textContent = durationText(weekMinutes);
  $("dashSessionCount").textContent = logs.length;
  $("dashTotalTime").textContent = durationText(total);

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()-i);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    days.push({key,label:d.toLocaleDateString(undefined,{weekday:"short"}),minutes:minutesFor(logs.filter(x=>x.date===key))});
  }
  const max = Math.max(60, ...days.map(d=>d.minutes));
  $("weeklyChart").innerHTML = days.map(d => {
    const height = Math.max(d.minutes ? 5 : 2, Math.round(d.minutes/max*100));
    return `<div class="day-column"><span class="bar-value">${d.minutes ? safe(durationText(d.minutes)) : ""}</span><div class="bar-track"><div class="bar-fill" style="height:${height}%" title="${safe(d.label)}: ${safe(durationText(d.minutes))}"></div></div><span class="day-label">${safe(d.label)}</span></div>`;
  }).join("");

  const subjects = new Map();
  logs.forEach(x => { const name = (x.subject || "Unspecified").trim() || "Unspecified"; subjects.set(name,(subjects.get(name)||0)+(Number(x.durationMinutes)||0)); });
  const subjectRows = [...subjects.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6);
  const subjectTotal = subjectRows.reduce((sum,x)=>sum+x[1],0);
  $("subjectBreakdown").innerHTML = subjectRows.length ? subjectRows.map(([name,minutes]) => `<div class="subject-row" style="${subjectStyle(name)}"><div class="subject-meta"><strong><span class="subject-dot"></span>${safe(name)}</strong><span>${safe(durationText(minutes))}</span></div><div class="subject-track"><div class="subject-fill" style="width:${subjectTotal ? Math.round(minutes/subjectTotal*100) : 0}%"></div></div></div>`).join("") : '<p class="muted">Log a study session to see your subject breakdown.</p>';

  const recent = [...logs].sort((a,b)=>(b.date||"").localeCompare(a.date||"")).slice(0,5);
  $("recentSessions").innerHTML = recent.length ? recent.map(x=>`<div class="recent-row"><span class="muted">${safe(formatDate(x.date))}</span><div><strong style="${subjectStyle(x.subject)}"><span class="subject-dot"></span>${safe(x.subject||"Study session")}</strong><small>${safe(x.topic||x.studyType||"Study session")}</small></div><strong>${safe(durationText(Number(x.durationMinutes)||0))}</strong></div>`).join("") : '<div class="empty"><strong>No study sessions yet</strong><p class="muted">Your saved sessions will show up here.</p></div>';
  $("dashboardUpdated").textContent = "Live · synced with your study log";
}
function renderLogs() {
  const total = logs.reduce((sum, x) => sum + Number(x.durationMinutes || 0), 0);
  renderDashboard(total);
  $("sessionCount").textContent = logs.length;
  $("totalStudyTime").textContent = durationText(total);
  const sorted = [...logs].sort((a,b) => (b.date || "").localeCompare(a.date || ""));
  if (!sorted.length) {
    $("studyLogList").innerHTML = '<div class="empty"><strong>No study sessions yet</strong><p class="muted">Add a manual entry or save a timer session.</p></div>';
    return;
  }
  $("studyLogList").innerHTML = sorted.map(x => `
    <article class="log-row">
      <span class="muted">${safe(formatDate(x.date))}</span>
      <div class="log-info"><strong style="${subjectStyle(x.subject)}"><span class="subject-dot"></span>${safe(x.subject || "Study session")}</strong><small>${safe(x.topic || x.studyType || "Study session")}</small></div>
      <strong>${safe(durationText(Number(x.durationMinutes) || 0))}</strong>
      <div class="row-actions"><button class="link-btn" data-edit="${safe(x.id)}" type="button">Edit</button><button class="link-btn danger" data-delete="${safe(x.id)}" type="button">Delete</button></div>
    </article>`).join("");
}
function listenToLogs(user) {
  if (stopListening) stopListening();
  const q = query(collection(db,"studyLogs"),where("ownerUid","==",user.uid));
  stopListening = onSnapshot(q, snap => {
    logs = snap.docs.map(d => ({id:d.id,...d.data()}));
    renderLogs();
    message("logStatus","Study log synced.","success");
  }, err => {
    console.error("Firestore studyLogs listener:",err);
    message("logStatus",`Could not load records (${err.code || err.message}). Check Firestore rules.`,"error");
  });
}
function resetForm() {
  editingId = null;
  $("logForm").reset();
  $("studyDate").value = localDate();
$("taskDate").value = localDate();
  $("durationHours").value = "1";
  $("durationMinutes").value = "0";
  $("logFormTitle").textContent = "Add a study session";
  $("saveLogButton").textContent = "Save session";
  $("cancelEditButton").hidden = true;
}
$("logForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser) return message("logStatus","Please sign in first.","error");
  const hours = Number($("durationHours").value), minutes = Number($("durationMinutes").value);
  const total = hours * 60 + minutes;
  if (!$("subject").value.trim()) return message("logStatus","Enter a subject.","error");
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || minutes < 0 || minutes > 59 || total < 1)
    return message("logStatus","Enter a duration greater than zero; minutes must be 0–59.","error");
  const data = {
    ownerUid:currentUser.uid, date:$("studyDate").value, subject:$("subject").value.trim(),
    topic:$("topic").value.trim(), studyType:$("studyType").value, durationMinutes:total,
    updatedAt:serverTimestamp()
  };
  $("saveLogButton").disabled = true;
  try {
    if (editingId) await updateDoc(doc(db,"studyLogs",editingId),data);
    else await addDoc(collection(db,"studyLogs"),{...data,createdAt:serverTimestamp()});
    message("logStatus",editingId ? "Study session updated." : "Study session saved.","success");
    resetForm();
  } catch (error) {
    console.error("Saving study session:",error);
    message("logStatus",`Could not save (${error.code || error.message}). Check Firestore rules.`,"error");
  } finally { $("saveLogButton").disabled = false; }
});
$("cancelEditButton").addEventListener("click",resetForm);
$("studyLogList").addEventListener("click",async event => {
  const edit = event.target.closest("[data-edit]"), del = event.target.closest("[data-delete]");
  if (edit) {
    const item = logs.find(x => x.id === edit.dataset.edit);
    if (!item) return;
    editingId = item.id;
    $("studyDate").value = item.date || localDate();
    $("subject").value = item.subject || "";
    $("topic").value = item.topic || "";
    $("studyType").value = item.studyType || "";
    $("durationHours").value = Math.floor((item.durationMinutes || 0)/60);
    $("durationMinutes").value = (item.durationMinutes || 0)%60;
    $("logFormTitle").textContent = "Edit study session";
    $("saveLogButton").textContent = "Update session";
    $("cancelEditButton").hidden = false;
    $("logForm").scrollIntoView({behavior:"smooth",block:"center"});
  }
  if (del) {
    const item = logs.find(x => x.id === del.dataset.delete);
    if (!item || !confirm(`Delete the study session for ${item.subject}?`)) return;
    try { await deleteDoc(doc(db,"studyLogs",item.id)); }
    catch(error) { console.error(error); message("logStatus",`Delete failed (${error.code || error.message}).`,"error"); }
  }
});

function elapsed() { return elapsedMs + (running ? Date.now() - startedAt : 0); }
function showTimer() {
  const sec = Math.floor(elapsed()/1000);
  $("timerDisplay").textContent = [Math.floor(sec/3600),Math.floor(sec%3600/60),sec%60].map(n=>String(n).padStart(2,"0")).join(":");
}
function updateTimerButtons() {
  $("startTimerButton").hidden = running;
  $("pauseTimerButton").hidden = !running;
  $("stopTimerButton").disabled = elapsed() < 1000;
}
$("startTimerButton").addEventListener("click",() => {
  if (running) return;
  running = true; startedAt = Date.now();
  $("timerState").textContent = elapsedMs ? "Timer resumed" : "Timer running";
  $("startTimerButton").textContent = "Resume";
  tick = setInterval(showTimer,250);
  updateTimerButtons();
});
$("pauseTimerButton").addEventListener("click",() => {
  if (!running) return;
  elapsedMs = elapsed(); running = false; clearInterval(tick); tick = null;
  showTimer(); $("timerState").textContent = "Paused"; updateTimerButtons();
});
$("stopTimerButton").addEventListener("click",() => {
  const seconds = Math.floor(elapsed()/1000);
  if (seconds < 1) return;
  running = false; clearInterval(tick); tick = null;
  const totalMinutes = Math.max(1,Math.round(seconds/60));
  elapsedMs = 0; showTimer();
  $("timerState").textContent = "Stopped — review and save below";
  $("studyDate").value = localDate();
$("taskDate").value = localDate();
  $("durationHours").value = Math.floor(totalMinutes/60);
  $("durationMinutes").value = totalMinutes%60;
  updateTimerButtons();
  $("logForm").scrollIntoView({behavior:"smooth",block:"center"});
  $("subject").focus();
  message("logStatus",`Timer captured ${durationText(totalMinutes)}. Enter a subject and save.`,"success");
});

function resetTaskForm() {
  editingTaskId = null;
  $("taskForm").reset();
  $("taskDate").value = localDate();
  $("taskDuration").value = "60";
  $("taskFormTitle").textContent = "Add a study task";
  $("saveTaskButton").textContent = "Add task";
  $("cancelTaskEdit").hidden = true;
}
function renderTasks() {
  const today = localDate();
  const open = tasks.filter(t => !t.completed);
  const done = tasks.filter(t => t.completed);
  const overdue = open.filter(t => t.date && t.date < today);
  $("plannerOpenCount").textContent = `${open.length} open tasks`;
  $("plannerDoneCount").textContent = `${done.length} completed`;
  $("plannerOverdueCount").textContent = `${overdue.length} overdue`;
  const subjects = [...new Set(tasks.map(t => (t.subject || "Unspecified").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const subjectFilter = $("taskSubjectFilter");
  const selectedSubject = subjectFilter.value || "all";
  subjectFilter.innerHTML = '<option value="all">All subjects</option>' + subjects.map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("");
  subjectFilter.value = subjects.includes(selectedSubject) ? selectedSubject : "all";
  const filter = $("taskFilter").value;
  let shown = [...tasks];
  if (filter === "upcoming") shown = shown.filter(t=>!t.completed && (t.date || "") >= today);
  if (filter === "overdue") shown = shown.filter(t=>!t.completed && (t.date || "") < today);
  if (filter === "completed") shown = shown.filter(t=>t.completed);
  if (subjectFilter.value !== "all") shown = shown.filter(t=>(t.subject || "Unspecified").trim() === subjectFilter.value);
  shown.sort((a,b)=>(a.date||"").localeCompare(b.date||"") || (a.startTime||"").localeCompare(b.startTime||""));
  if (!shown.length) {
    $("taskList").innerHTML = '<div class="empty"><strong>No tasks in this view</strong><p class="muted">Add a task or change the filters.</p></div>';
    return;
  }
  $("taskList").innerHTML = shown.map(t => {
    const meta = [formatTaskDate(t.date), t.startTime || "No start time", `${Number(t.estimatedMinutes)||0} min`, t.topic || ""].filter(Boolean).join(" · ");
    return `<article class="task-card ${t.completed ? "completed" : ""}" style="--task-color:${subjectColor(t.subject)}">
      <input class="task-check" type="checkbox" data-task-complete="${safe(t.id)}" ${t.completed ? "checked" : ""} aria-label="Mark task complete">
      <div><div class="task-title">${safe(t.title)}</div><div class="task-meta"><span class="subject-chip"><span class="subject-dot" style="--subject-color:${subjectColor(t.subject)}"></span>${safe(t.subject || "Unspecified")}</span><span>${safe(meta)}</span></div></div>
      <div class="task-actions"><button class="link-btn" type="button" data-task-edit="${safe(t.id)}">Edit</button><button class="link-btn danger" type="button" data-task-delete="${safe(t.id)}">Delete</button></div>
    </article>`;
  }).join("");
}
function listenToTasks(user) {
  if (stopTaskListening) stopTaskListening();
  const q = query(collection(db,"tasks"),where("ownerUid","==",user.uid));
  stopTaskListening = onSnapshot(q, snap => {
    tasks = snap.docs.map(d=>({id:d.id,...d.data()}));
    renderTasks();
    message("taskStatus","Planner synced.","success");
  }, err => {
    console.error("Firestore tasks listener:",err);
    message("taskStatus",`Could not load planner tasks (${err.code || err.message}). Check Firestore rules.`);
  });
}
$("taskForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser) return message("taskStatus","Please sign in first.");
  const title = $("taskTitle").value.trim();
  const subject = $("taskSubject").value.trim();
  const date = $("taskDate").value;
  const estimatedMinutes = Number($("taskDuration").value);
  if (!title || !subject || !date || !Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 1440)
    return message("taskStatus","Enter a task, subject, date and duration between 1 and 1440 minutes.");
  const data = {ownerUid:currentUser.uid,title,subject,topic:$("taskTopic").value.trim(),date,startTime:$("taskTime").value,estimatedMinutes,updatedAt:serverTimestamp()};
  $("saveTaskButton").disabled = true;
  try {
    if (editingTaskId) await updateDoc(doc(db,"tasks",editingTaskId),data);
    else await addDoc(collection(db,"tasks"),{...data,completed:false,createdAt:serverTimestamp()});
    message("taskStatus",editingTaskId ? "Task updated." : "Task added to your planner.","success");
    resetTaskForm();
  } catch(error) {
    console.error("Saving planner task:",error);
    message("taskStatus",`Could not save task (${error.code || error.message}). Check Firestore rules.`);
  } finally { $("saveTaskButton").disabled = false; }
});
$("cancelTaskEdit").addEventListener("click",resetTaskForm);
$("taskFilter").addEventListener("change",renderTasks);
$("taskSubjectFilter").addEventListener("change",renderTasks);
$("taskList").addEventListener("click",async event => {
  const edit = event.target.closest("[data-task-edit]");
  const del = event.target.closest("[data-task-delete]");
  if (edit) {
    const task = tasks.find(t=>t.id===edit.dataset.taskEdit);
    if (!task) return;
    editingTaskId = task.id;
    $("taskTitle").value = task.title || "";
    $("taskSubject").value = task.subject || "";
    $("taskTopic").value = task.topic || "";
    $("taskDate").value = task.date || localDate();
    $("taskTime").value = task.startTime || "";
    $("taskDuration").value = task.estimatedMinutes || 60;
    $("taskFormTitle").textContent = "Edit study task";
    $("saveTaskButton").textContent = "Update task";
    $("cancelTaskEdit").hidden = false;
    $("taskForm").scrollIntoView({behavior:"smooth",block:"center"});
  }
  if (del) {
    const task = tasks.find(t=>t.id===del.dataset.taskDelete);
    if (!task || !confirm(`Delete task: ${task.title}?`)) return;
    try { await deleteDoc(doc(db,"tasks",task.id)); }
    catch(error) { message("taskStatus",`Delete failed (${error.code || error.message}).`); }
  }
});
$("taskList").addEventListener("change",async event => {
  const checkbox = event.target.closest("[data-task-complete]");
  if (!checkbox || !currentUser) return;
  const task = tasks.find(t=>t.id===checkbox.dataset.taskComplete);
  if (!task) return;
  checkbox.disabled = true;
  try { await updateDoc(doc(db,"tasks",task.id),{completed:checkbox.checked,updatedAt:serverTimestamp()}); }
  catch(error) { checkbox.checked = !checkbox.checked; message("taskStatus",`Could not update task (${error.code || error.message}).`); }
  finally { checkbox.disabled = false; }
});

function showView(view) {
  ["dashboard", "studyLog", "planner"].forEach(name => {
    const section = $(`${name}View`);
    if (section) section.hidden = name !== view;
  });
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  if (view === "planner") renderTasks();
}
document.querySelectorAll("[data-view], [data-go]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view || button.dataset.go)));

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("themeToggle").textContent = theme === "dark" ? "☀" : "☾";
}
const savedTheme = localStorage.getItem("studyPlannerTheme");
applyTheme(savedTheme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("themeToggle").addEventListener("click",() => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("studyPlannerTheme",next); applyTheme(next);
});

onAuthStateChanged(auth,async user => {
  currentUser = user;
  if (!user) {
    if (stopListening) stopListening();
    stopListening = null; if (stopTaskListening) stopTaskListening(); stopTaskListening = null; logs = []; tasks = [];
    $("appView").hidden = true; $("authView").hidden = false;
    return;
  }
  $("authView").hidden = true; $("appView").hidden = false;
  showView("dashboard");
  $("userEmail").textContent = user.email || "Student";
  $("databaseStatus").textContent = "Connecting to your private database…";
  try {
    await ensureProfile(user);
    $("databaseStatus").textContent = "Your private database is connected.";
    $("databaseStatus").className = "status success";
    listenToLogs(user);
    listenToTasks(user);
  } catch(error) {
    console.error("Firestore profile:",error);
    $("databaseStatus").textContent = `Database connection failed (${error.code || error.message}).`;
    $("databaseStatus").className = "status error";
  }
});
$("studyDate").value = localDate();
$("taskDate").value = localDate();
setMode("login");
