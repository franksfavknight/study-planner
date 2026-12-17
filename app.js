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
let stopNoteListening = null;
let stopResourceListening = null;
let notes = [];
let resources = [];
let editingNoteId = null;
let editingResourceId = null;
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

  // Count consecutive calendar days with at least one saved study session.
  // If there is no activity today, allow the streak to continue from yesterday.
  const activeDates = new Set(logs.filter(x => x.date && (Number(x.durationMinutes) || 0) > 0).map(x => x.date));
  let streak = 0;
  const streakCursor = new Date(`${today}T00:00:00`);
  if (!activeDates.has(today)) streakCursor.setDate(streakCursor.getDate() - 1);
  while (activeDates.has(dateKey(streakCursor))) {
    streak++;
    streakCursor.setDate(streakCursor.getDate() - 1);
  }
  $("dashCurrentStreak").textContent = `${streak} ${streak === 1 ? "day" : "days"}`;
  $("dashStreakCaption").textContent = streak ? "Consecutive days with study activity" : "Log a session today to start a streak";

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
  renderAnalytics();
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
$("planDeadline").value = localDate();
renderDraftSubtasks();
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
$("planDeadline").value = localDate();
renderDraftSubtasks();
  $("durationHours").value = Math.floor(totalMinutes/60);
  $("durationMinutes").value = totalMinutes%60;
  updateTimerButtons();
  $("logForm").scrollIntoView({behavior:"smooth",block:"center"});
  $("subject").focus();
  message("logStatus",`Timer captured ${durationText(totalMinutes)}. Enter a subject and save.`,"success");
});

let draftSubtasks = [];
function renderDraftSubtasks() {
  const list = $("draftSubtaskList");
  list.innerHTML = draftSubtasks.length ? draftSubtasks.map((s,i)=>`<li><span>${safe(s.title)}</span><button class="link-btn danger" type="button" data-draft-remove="${i}">Remove</button></li>`).join("") : '<li class="muted small">No subtasks added yet.</li>';
}
function resetPlanForm() {
  editingTaskId = null;
  draftSubtasks = [];
  $("planForm").reset();
  $("planDeadline").value = localDate();
  $("planManualProgress").value = "0";
  $("planFormTitle").textContent = "Create a new plan";
  $("savePlanButton").textContent = "Save plan";
  $("cancelPlanEdit").hidden = true;
  renderDraftSubtasks();
}
function daysRemaining(deadline) {
  const now = new Date(); now.setHours(0,0,0,0);
  const end = new Date(`${deadline}T00:00:00`);
  return Math.ceil((end-now)/86400000);
}
function planProgress(plan) {
  if (plan.completed) return 100;
  const subs = Array.isArray(plan.subtasks) ? plan.subtasks : [];
  if (subs.length) return Math.round(subs.filter(s=>s.completed).length/subs.length*100);
  return Math.max(0,Math.min(100,Number(plan.manualProgress)||0));
}
function renderPlans() {
  const today = localDate();
  const active = tasks.filter(p=>planProgress(p)<100 && daysRemaining(p.deadline)>=0);
  const completed = tasks.filter(p=>planProgress(p)>=100 || p.completed);
  const overdue = tasks.filter(p=>!p.completed && planProgress(p)<100 && p.deadline && p.deadline<today);
  $("plannerActiveCount").textContent = `${active.length} active plans`;
  $("plannerDoneCount").textContent = `${completed.length} completed`;
  $("plannerOverdueCount").textContent = `${overdue.length} overdue`;
  renderPlannerCalendar();
  const subjects = [...new Set(tasks.map(p=>(p.subject||"Unspecified").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const sf = $("planSubjectFilter"), prior = sf.value || "all";
  sf.innerHTML = '<option value="all">All subjects</option>'+subjects.map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("");
  sf.value = subjects.includes(prior) ? prior : "all";
  let shown = [...tasks];
  const filter = $("planFilter").value;
  if (filter === "active") shown = shown.filter(p=>!p.completed && planProgress(p)<100 && p.deadline>=today);
  if (filter === "overdue") shown = shown.filter(p=>!p.completed && planProgress(p)<100 && p.deadline<today);
  if (filter === "completed") shown = shown.filter(p=>p.completed || planProgress(p)>=100);
  if (sf.value !== "all") shown = shown.filter(p=>(p.subject||"Unspecified").trim()===sf.value);
  shown.sort((a,b)=>(a.deadline||"").localeCompare(b.deadline||""));
  if (!shown.length) { $("planList").innerHTML='<div class="empty"><strong>No plans in this view</strong><p class="muted">Create a plan and set its deadline to get started.</p></div>'; return; }
  $("planList").innerHTML = shown.map(p=>{
    const progress=planProgress(p), days=daysRemaining(p.deadline), isDone=p.completed||progress>=100;
    const badge=isDone?'Completed':days<0?`${Math.abs(days)} days overdue`:days===0?'Due today':`${days} days left`;
    const badgeClass=isDone?'done':days<0?'overdue':'';
    const subs=Array.isArray(p.subtasks)?p.subtasks:[];
    const checklist=subs.length?`<ul class="plan-subtasks">${subs.map((s,i)=>`<li><input type="checkbox" data-subtask-toggle="${safe(p.id)}" data-subtask-index="${i}" ${s.completed?'checked':''} aria-label="Complete ${safe(s.title)}"><span class="${s.completed?'checked':''}">${safe(s.title)}</span></li>`).join("")}</ul>`:'';
    return `<article class="plan-card ${isDone?'is-complete':''}" style="--plan-color:${subjectColor(p.subject)}"><div class="plan-card-head"><div><div class="plan-title">${safe(p.title)}</div><div class="plan-meta"><span class="subject-chip"><span class="subject-dot" style="--subject-color:${subjectColor(p.subject)}"></span>${safe(p.subject||'Unspecified')}</span><span>Deadline: ${safe(formatTaskDate(p.deadline))}</span></div></div><span class="deadline-badge ${badgeClass}">${badge}</span></div>${p.description?`<p class="plan-description">${safe(p.description)}</p>`:''}<div class="plan-progress-track"><div class="plan-progress-fill" style="width:${progress}%"></div></div><div class="plan-progress-label">${progress}% complete${subs.length?` · ${subs.filter(s=>s.completed).length}/${subs.length} subtasks`:''}</div>${checklist}<div class="plan-actions"><button class="link-btn" type="button" data-plan-edit="${safe(p.id)}">Edit</button><button class="link-btn danger" type="button" data-plan-delete="${safe(p.id)}">Delete</button></div></article>`;
  }).join("");
}
let calendarCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
function dateKey(d) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
function renderPlannerCalendar() {
  const grid = $("plannerCalendarGrid"); if (!grid) return;
  const year=calendarCursor.getFullYear(), month=calendarCursor.getMonth();
  $("calendarMonthLabel").textContent=calendarCursor.toLocaleDateString(undefined,{month:"long",year:"numeric"});
  const first=new Date(year,month,1), offset=(first.getDay()+6)%7, days=new Date(year,month+1,0).getDate();
  const cells=[];
  for(let i=0;i<offset;i++) cells.push('<div class="calendar-empty"></div>');
  for(let day=1;day<=days;day++){
    const key=dateKey(new Date(year,month,day));
    const due=tasks.filter(p=>p.deadline===key);
    const dots=due.slice(0,4).map(p=>`<i class="calendar-dot" style="--subject-color:${subjectColor(p.subject)}"></i>`).join("");
    const today=key===localDate()?" today":"";
    const dayColor=due.length?subjectColor(due[0].subject):"";
    const dayStyle=due.length?` style="--day-plan-color:${dayColor}"`:"";
    cells.push(`<button type="button" class="calendar-day${today}${due.length?' has-plans':''}"${dayStyle} data-calendar-date="${key}" aria-label="${key}, ${due.length} deadlines"><span class="calendar-day-number">${day}</span><span class="calendar-day-content">${dots}${due.length?`<small>${due.length} ${due.length===1?'plan':'plans'}</small>`:""}</span></button>`);
  }
  grid.innerHTML=cells.join("");
}
function showCalendarDate(key) {
  const due=tasks.filter(p=>p.deadline===key);
  const el=$("calendarDayDetails");
  if(!due.length){el.textContent=`No plan deadlines on ${formatTaskDate(key)}.`;return;}
  el.innerHTML=`<strong>${safe(formatTaskDate(key))}</strong><div class="calendar-plan-list">${due.map(p=>`<div class="calendar-plan-item"><i class="calendar-dot" style="--subject-color:${subjectColor(p.subject)}"></i><span><strong>${safe(p.title)}</strong><small>${safe(p.subject||"Unspecified")} · ${p.completed||planProgress(p)>=100?"Completed":"Due"}</small></span></div>`).join("")}</div>`;
}
function normalizeStudyDate(value) {
  if (!value) return "";
  if (typeof value === "string") {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "" : dateKey(new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  }
  if (value && typeof value.toDate === "function") {
    const parsed = value.toDate();
    return dateKey(new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  }
  return "";
}
function renderAnalytics() {
  const totals = new Map();
  const logsByDay = new Map();
  logs.forEach(x => {
    const key = normalizeStudyDate(x.date);
    const mins = Math.max(0, Number(x.durationMinutes) || 0);
    if (!key) return;
    totals.set(key, (totals.get(key) || 0) + mins);
    if (!logsByDay.has(key)) logsByDay.set(key, []);
    logsByDay.get(key).push(x);
  });
  const activeKeys = [...totals.entries()].filter(([,mins]) => mins > 0).map(([key]) => key).sort();
  const today = localDate();
  let current = 0, cursor = new Date(`${today}T00:00:00`);
  if (!totals.has(today) || totals.get(today) <= 0) cursor.setDate(cursor.getDate() - 1);
  while ((totals.get(dateKey(cursor)) || 0) > 0) { current++; cursor.setDate(cursor.getDate() - 1); }
  let longest = 0, run = 0, prev = null;
  activeKeys.forEach(k => {
    const d = new Date(`${k}T00:00:00`);
    run = prev && (d - prev) / 86400000 === 1 ? run + 1 : 1;
    longest = Math.max(longest, run); prev = d;
  });
  const total = logs.reduce((a,x) => a + Math.max(0, Number(x.durationMinutes) || 0), 0);
  $("analyticsStudyDays").textContent = activeKeys.length;
  $("analyticsTotalHours").textContent = durationText(total);
  $("analyticsCurrentStreak").textContent = current;
  $("analyticsLongestStreak").textContent = longest;

  const end = new Date(); end.setHours(0,0,0,0);
  const start = new Date(end); start.setDate(start.getDate() - 363); start.setDate(start.getDate() - ((start.getDay()+6)%7));
  const weeks = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate()+7)) {
    const week = [];
    for (let r=0; r<7; r++) {
      const day = new Date(d); day.setDate(day.getDate()+r);
      if (day > end) { week.push(null); continue; }
      const key = dateKey(day), mins = totals.get(key) || 0;
      // Heatmap thresholds are based on total study hours logged per day:
      // 0 h = grey; >0 to <4 h = light green; 4 to <6 h = green;
      // 6 to <8 h = dark green; 8+ h = darkest green.
      const hours = mins / 60;
      const level = mins <= 0 ? 0 : hours < 4 ? 1 : hours < 6 ? 2 : hours < 8 ? 3 : 4;
      const colors = ["#ebedf0", "#c6e48b", "#7bc96f", "#239a3b", "#196127"];
      week.push({key, mins, level, color:colors[level], label:day.toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})});
    }
    weeks.push(week);
  }
  const heat = $("activityHeatmap");
  heat.innerHTML = weeks.map(week => `<div class="heat-week">${week.map(day => day
    ? `<button type="button" class="heat-cell level-${day.level}" data-heat-date="${day.key}" style="background-color:${day.color}!important" title="${day.label}: ${durationText(day.mins)}" aria-label="${day.label}: ${durationText(day.mins)}"></button>`
    : '<span class="heat-cell heat-blank"></span>').join("")}</div>`).join("");

  const subjects = new Map();
  logs.forEach(x => { const name=(x.subject||"Unspecified").trim()||"Unspecified"; subjects.set(name,(subjects.get(name)||0)+(Number(x.durationMinutes)||0)); });
  const sorted=[...subjects.entries()].sort((a,b)=>b[1]-a[1]), sum=sorted.reduce((a,x)=>a+x[1],0);
  $("analyticsSubjectBreakdown").innerHTML = sorted.length ? sorted.map(([name,mins]) => `<div class="subject-row" style="${subjectStyle(name)}"><div class="subject-meta"><strong><span class="subject-dot"></span>${safe(name)}</strong><span>${safe(durationText(mins))}</span></div><div class="subject-track"><div class="subject-fill" style="width:${sum?mins/sum*100:0}%"></div></div></div>`).join("") : '<p class="muted">Log a study session to see your subject breakdown.</p>';
}
$("calendarPrev").addEventListener("click",()=>{calendarCursor.setMonth(calendarCursor.getMonth()-1);renderPlannerCalendar();});
$("calendarNext").addEventListener("click",()=>{calendarCursor.setMonth(calendarCursor.getMonth()+1);renderPlannerCalendar();});
$("plannerCalendarGrid").addEventListener("click",e=>{const b=e.target.closest("[data-calendar-date]");if(b)showCalendarDate(b.dataset.calendarDate);});
$("activityHeatmap").addEventListener("click",e=>{const b=e.target.closest("[data-heat-date]");if(!b)return;const key=b.dataset.heatDate,dayLogs=logs.filter(x=>normalizeStudyDate(x.date)===key),mins=dayLogs.reduce((a,x)=>a+(Number(x.durationMinutes)||0),0);$("activityDayDetails").innerHTML=`<strong>${safe(formatTaskDate(key))}</strong> · ${safe(durationText(mins))}${dayLogs.length?`<div class="heat-day-sessions">${dayLogs.map(x=>`<div>${safe(x.subject||"Study session")} — ${safe(x.topic||x.studyType||"Session")} · ${safe(durationText(Number(x.durationMinutes)||0))}</div>`).join("")}</div>`:'<div>No study sessions recorded.</div>'}`;});

function listenToTasks(user) {
  if (stopTaskListening) stopTaskListening();
  const q=query(collection(db,"tasks"),where("ownerUid","==",user.uid));
  stopTaskListening=onSnapshot(q,snap=>{tasks=snap.docs.map(d=>{const data=d.data();return {id:d.id,...data,deadline:data.deadline||data.date||"",description:data.description||data.topic||"",subtasks:Array.isArray(data.subtasks)?data.subtasks:[],manualProgress:Number(data.manualProgress)||0};});renderPlans();message("planStatus","Plans synced.","success");},err=>{console.error("Firestore tasks listener:",err);message("planStatus",`Could not load plans (${err.code||err.message}). Check Firestore rules.`);});
}
$("addSubtaskButton").addEventListener("click",()=>{
  const title=$("newSubtaskTitle").value.trim();
  if(!title) return;
  if(draftSubtasks.some(s=>s.title.toLowerCase()===title.toLowerCase())) return message("planStatus","That subtask is already on this plan.");
  draftSubtasks.push({title,completed:false}); $("newSubtaskTitle").value=""; renderDraftSubtasks();
});
$("newSubtaskTitle").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("addSubtaskButton").click();}});
$("draftSubtaskList").addEventListener("click",e=>{const b=e.target.closest("[data-draft-remove]");if(!b)return;draftSubtasks.splice(Number(b.dataset.draftRemove),1);renderDraftSubtasks();});
$("planForm").addEventListener("submit",async event=>{
  event.preventDefault(); if(!currentUser)return message("planStatus","Please sign in first.");
  const title=$("planTitle").value.trim(),subject=$("planSubject").value.trim(),deadline=$("planDeadline").value,manualProgress=Number($("planManualProgress").value);
  if(!title||!subject||!deadline||!Number.isInteger(manualProgress)||manualProgress<0||manualProgress>100)return message("planStatus","Enter a title, subject, deadline and progress from 0 to 100.");
  const data={ownerUid:currentUser.uid,title,subject,deadline,description:$("planDescription").value.trim(),subtasks:draftSubtasks.map(s=>({title:s.title,completed:!!s.completed})),manualProgress,completed:draftSubtasks.length?draftSubtasks.every(s=>s.completed):manualProgress===100,updatedAt:serverTimestamp()};
  $("savePlanButton").disabled=true;
  try{if(editingTaskId)await updateDoc(doc(db,"tasks",editingTaskId),data);else await addDoc(collection(db,"tasks"),{...data,createdAt:serverTimestamp()});message("planStatus",editingTaskId?"Plan updated.":"Plan created.","success");resetPlanForm();}
  catch(error){console.error("Saving plan:",error);message("planStatus",`Could not save plan (${error.code||error.message}). Check Firestore rules.`);}
  finally{$("savePlanButton").disabled=false;}
});
$("cancelPlanEdit").addEventListener("click",resetPlanForm);
$("planFilter").addEventListener("change",renderPlans);
$("planSubjectFilter").addEventListener("change",renderPlans);
$("planList").addEventListener("click",async e=>{
  const edit=e.target.closest("[data-plan-edit]"),del=e.target.closest("[data-plan-delete]");
  if(edit){const p=tasks.find(x=>x.id===edit.dataset.planEdit);if(!p)return;editingTaskId=p.id;$("planTitle").value=p.title||"";$("planSubject").value=p.subject||"";$("planDeadline").value=p.deadline||localDate();$("planDescription").value=p.description||"";$("planManualProgress").value=p.manualProgress||0;draftSubtasks=(Array.isArray(p.subtasks)?p.subtasks:[]).map(s=>({title:s.title,completed:!!s.completed}));renderDraftSubtasks();$("planFormTitle").textContent="Edit plan";$("savePlanButton").textContent="Update plan";$("cancelPlanEdit").hidden=false;$("planForm").scrollIntoView({behavior:"smooth",block:"center"});}
  if(del){const p=tasks.find(x=>x.id===del.dataset.planDelete);if(!p||!confirm(`Delete plan: ${p.title}?`))return;try{await deleteDoc(doc(db,"tasks",p.id));}catch(error){message("planStatus",`Delete failed (${error.code||error.message}).`);}}
});
$("planList").addEventListener("change",async e=>{
  const box=e.target.closest("[data-subtask-toggle]");if(!box||!currentUser)return;
  const p=tasks.find(x=>x.id===box.dataset.subtaskToggle);if(!p)return;
  const subs=(Array.isArray(p.subtasks)?p.subtasks:[]).map(s=>({...s}));const i=Number(box.dataset.subtaskIndex);if(!subs[i])return;
  subs[i].completed=box.checked;const complete=subs.length>0&&subs.every(s=>s.completed);
  box.disabled=true;
  try{await updateDoc(doc(db,"tasks",p.id),{subtasks:subs,completed:complete,updatedAt:serverTimestamp()});}
  catch(error){box.checked=!box.checked;message("planStatus",`Could not update subtask (${error.code||error.message}).`);}
  finally{box.disabled=false;}
});


// ---------------- Notes & Resources ----------------
function refreshSubjectFilter(selectId, items) {
  const el = $(selectId); if (!el) return;
  const previous = el.value || "all";
  const subjects = [...new Set(items.map(x => (x.subject || "").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  el.innerHTML = '<option value="all">All subjects</option>' + subjects.map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("");
  el.value = subjects.includes(previous) ? previous : "all";
}
function resetNoteForm() {
  editingNoteId=null; $("noteForm").reset(); $("noteFormTitle").textContent="Create a note"; $("saveNoteButton").textContent="Save note"; $("cancelNoteEdit").hidden=true;
}
function resetResourceForm() {
  editingResourceId=null; $("resourceForm").reset(); $("resourceFormTitle").textContent="Save a resource"; $("saveResourceButton").textContent="Save resource"; $("cancelResourceEdit").hidden=true;
}
function renderNotes() {
  refreshSubjectFilter("noteSubjectFilter",notes);
  const search=$("noteSearch").value.trim().toLowerCase(), subject=$("noteSubjectFilter").value;
  const filtered=notes.filter(n=>(subject==="all"||(n.subject||"")===subject)&&[n.title,n.subject,n.content,(n.tags||[]).join(" ")].join(" ").toLowerCase().includes(search)).sort((a,b)=>(b.updatedAt?.seconds||0)-(a.updatedAt?.seconds||0));
  $("noteCount").textContent=`${notes.length} ${notes.length===1?"note":"notes"}`;
  $("noteList").innerHTML=filtered.length?filtered.map(n=>`<article class="note-card"><div class="note-card-head"><div><h4>${safe(n.title)}</h4><div class="card-meta"><span class="subject-dot" style="${subjectStyle(n.subject)}"></span>${safe(n.subject||"Uncategorised")} · ${safe(n.updatedAt?.seconds?new Date(n.updatedAt.seconds*1000).toLocaleDateString():"Saved")}</div></div><div class="note-card-actions"><button type="button" data-note-edit="${n.id}">Edit</button><button type="button" class="danger" data-note-delete="${n.id}">Delete</button></div></div><p class="note-preview">${safe(n.content)}</p>${(n.tags||[]).length?`<div class="note-tags">${n.tags.map(t=>`<span class="note-tag">${safe(t)}</span>`).join("")}</div>`:""}</article>`).join(""):'<div class="empty"><p class="muted">No matching notes yet. Create your first note using the form.</p></div>';
}
function renderResources() {
  refreshSubjectFilter("resourceSubjectFilter",resources);
  const search=$("resourceSearch").value.trim().toLowerCase(), subject=$("resourceSubjectFilter").value;
  const filtered=resources.filter(r=>(subject==="all"||(r.subject||"")===subject)&&[r.title,r.subject,r.type,r.description,r.url].join(" ").toLowerCase().includes(search)).sort((a,b)=>(b.updatedAt?.seconds||0)-(a.updatedAt?.seconds||0));
  $("resourceCount").textContent=`${resources.length} ${resources.length===1?"resource":"resources"}`;
  $("resourceList").innerHTML=filtered.length?filtered.map(r=>`<article class="resource-card"><div class="resource-card-head"><div><h4>${safe(r.title)}</h4><div class="card-meta"><span class="subject-dot" style="${subjectStyle(r.subject)}"></span>${safe(r.subject||"Uncategorised")} · <span class="resource-type">${safe(r.type||"Other")}</span></div></div><div class="resource-card-actions"><button type="button" data-resource-edit="${r.id}">Edit</button><button type="button" class="danger" data-resource-delete="${r.id}">Delete</button></div></div>${r.description?`<p>${safe(r.description)}</p>`:""}<a class="resource-url" href="${safe(r.url)}" target="_blank" rel="noopener noreferrer">Open resource ↗</a></article>`).join(""):'<div class="empty"><p class="muted">No matching resources yet. Save a useful link using the form.</p></div>';
}
function listenToNotes(user) {
  if(stopNoteListening)stopNoteListening();
  const q=query(collection(db,"notes"),where("ownerUid","==",user.uid));
  stopNoteListening=onSnapshot(q,snap=>{notes=snap.docs.map(d=>({id:d.id,...d.data()}));renderNotes();},err=>{console.error("Notes listener:",err);message("noteStatus",`Could not load notes (${err.code||err.message}). Check Firestore rules.`);});
}
function listenToResources(user) {
  if(stopResourceListening)stopResourceListening();
  const q=query(collection(db,"resources"),where("ownerUid","==",user.uid));
  stopResourceListening=onSnapshot(q,snap=>{resources=snap.docs.map(d=>({id:d.id,...d.data()}));renderResources();},err=>{console.error("Resources listener:",err);message("resourceStatus",`Could not load resources (${err.code||err.message}). Check Firestore rules.`);});
}
$("noteForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!currentUser)return;
  const title=$("noteTitle").value.trim(),subject=$("noteSubject").value.trim(),content=$("noteContent").value.trim();
  if(!title||!subject||!content)return message("noteStatus","Please complete the title, subject and note.");
  const tags=$("noteTags").value.split(",").map(x=>x.trim()).filter(Boolean).slice(0,12);
  const data={ownerUid:currentUser.uid,title,subject,content,tags,updatedAt:serverTimestamp()};
  $("saveNoteButton").disabled=true;
  try{if(editingNoteId)await updateDoc(doc(db,"notes",editingNoteId),data);else await addDoc(collection(db,"notes"),{...data,createdAt:serverTimestamp()});message("noteStatus",editingNoteId?"Note updated.":"Note saved.","success");resetNoteForm();}
  catch(err){console.error(err);message("noteStatus",`Could not save note (${err.code||err.message}).`);}
  finally{$("saveNoteButton").disabled=false;}
});
$("noteList").addEventListener("click",async e=>{
  const edit=e.target.closest("[data-note-edit]"),del=e.target.closest("[data-note-delete]");
  if(edit){const n=notes.find(x=>x.id===edit.dataset.noteEdit);if(!n)return;editingNoteId=n.id;$("noteTitle").value=n.title||"";$("noteSubject").value=n.subject||"";$("noteTags").value=(n.tags||[]).join(", ");$("noteContent").value=n.content||"";$("noteFormTitle").textContent="Edit note";$("saveNoteButton").textContent="Update note";$("cancelNoteEdit").hidden=false;$("noteForm").scrollIntoView({behavior:"smooth",block:"center"});}
  if(del){const n=notes.find(x=>x.id===del.dataset.noteDelete);if(!n||!confirm(`Delete note: ${n.title}?`))return;try{await deleteDoc(doc(db,"notes",n.id));}catch(err){message("noteStatus",`Could not delete note (${err.code||err.message}).`);}}
});
$("cancelNoteEdit").addEventListener("click",resetNoteForm);
$("noteSearch").addEventListener("input",renderNotes);$("noteSubjectFilter").addEventListener("change",renderNotes);
$("resourceForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!currentUser)return;
  const title=$("resourceTitle").value.trim(),subject=$("resourceSubject").value.trim(),url=$("resourceUrl").value.trim();
  if(!title||!subject||!url)return message("resourceStatus","Please complete the title, subject and URL.");
  try{const parsed=new URL(url);if(!["http:","https:"].includes(parsed.protocol))throw new Error("Only http and https links are supported.");}catch(_){return message("resourceStatus","Enter a valid link beginning with https:// or http://.");}
  const data={ownerUid:currentUser.uid,title,subject,type:$("resourceType").value,url,description:$("resourceDescription").value.trim(),updatedAt:serverTimestamp()};
  $("saveResourceButton").disabled=true;
  try{if(editingResourceId)await updateDoc(doc(db,"resources",editingResourceId),data);else await addDoc(collection(db,"resources"),{...data,createdAt:serverTimestamp()});message("resourceStatus",editingResourceId?"Resource updated.":"Resource saved.","success");resetResourceForm();}
  catch(err){console.error(err);message("resourceStatus",`Could not save resource (${err.code||err.message}).`);}
  finally{$("saveResourceButton").disabled=false;}
});
$("resourceList").addEventListener("click",async e=>{
  const edit=e.target.closest("[data-resource-edit]"),del=e.target.closest("[data-resource-delete]");
  if(edit){const r=resources.find(x=>x.id===edit.dataset.resourceEdit);if(!r)return;editingResourceId=r.id;$("resourceTitle").value=r.title||"";$("resourceSubject").value=r.subject||"";$("resourceType").value=r.type||"Other";$("resourceUrl").value=r.url||"";$("resourceDescription").value=r.description||"";$("resourceFormTitle").textContent="Edit resource";$("saveResourceButton").textContent="Update resource";$("cancelResourceEdit").hidden=false;$("resourceForm").scrollIntoView({behavior:"smooth",block:"center"});}
  if(del){const r=resources.find(x=>x.id===del.dataset.resourceDelete);if(!r||!confirm(`Delete resource: ${r.title}?`))return;try{await deleteDoc(doc(db,"resources",r.id));}catch(err){message("resourceStatus",`Could not delete resource (${err.code||err.message}).`);}}
});
$("cancelResourceEdit").addEventListener("click",resetResourceForm);
$("resourceSearch").addEventListener("input",renderResources);$("resourceSubjectFilter").addEventListener("change",renderResources);

function showView(view) {
  ["dashboard", "studyLog", "planner", "analytics", "notes", "resources"].forEach(name => {
    const section = $(`${name}View`);
    if (section) section.hidden = name !== view;
  });
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  if (view === "planner") renderPlans();
  if (view === "analytics") renderAnalytics();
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
    stopListening = null; if (stopTaskListening) stopTaskListening(); stopTaskListening = null; if(stopNoteListening)stopNoteListening(); stopNoteListening=null; if(stopResourceListening)stopResourceListening(); stopResourceListening=null; logs = []; tasks = []; notes=[]; resources=[];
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
    listenToNotes(user);
    listenToResources(user);
  } catch(error) {
    console.error("Firestore profile:",error);
    $("databaseStatus").textContent = `Database connection failed (${error.code || error.message}).`;
    $("databaseStatus").className = "status error";
  }
});
$("studyDate").value = localDate();
$("planDeadline").value = localDate();
renderDraftSubtasks();
setMode("login");
