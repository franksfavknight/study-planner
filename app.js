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

function renderActivityHeatmap(totals) {
  const months = Number($("heatmapPeriod")?.value || 1);
  const end = new Date(); end.setHours(0,0,0,0);
  const start = new Date(end); start.setMonth(start.getMonth() - months); start.setDate(start.getDate() + 1);
  const weeks = [];
  // Start the first column at the selected range's first day. This keeps every
  // column a complete, evenly aligned seven-cell stack without a ragged corner.
  let week = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate()+1)) {
    const day = new Date(d), key = dateKey(day), mins = totals.get(key) || 0;
    const hours = mins / 60;
    const level = mins <= 0 ? 0 : hours < 4 ? 1 : hours < 6 ? 2 : hours < 8 ? 3 : 4;
    const colors = ["#ebedf0", "#c6e48b", "#7bc96f", "#239a3b", "#196127"];
    week.push({key, mins, level, color:colors[level], label:day.toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})});
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  if (week.length) { while (week.length < 7) week.push(null); weeks.push(week); }
  const host = $("activityHeatmap");
  const available = Math.max(220, host.parentElement?.clientWidth || host.clientWidth || 700);
  const cell = Math.max(10, Math.min(22, Math.floor((available - (weeks.length-1)*4) / Math.max(1,weeks.length))));
  host.style.setProperty("--heat-cell", `${cell}px`);
  host.style.setProperty("--heat-gap", `${Math.max(2, Math.round(cell*.22))}px`);
  host.innerHTML = weeks.map(days => `<div class="heat-week">${days.map(day => day
    ? `<button type="button" class="heat-cell level-${day.level}" data-heat-date="${day.key}" style="background-color:${day.color}!important" title="${day.label}: ${durationText(day.mins)}" aria-label="${day.label}: ${durationText(day.mins)}"></button>`
    : '<span class="heat-cell heat-blank"></span>').join("")}</div>`).join("");
}

function renderAnalyticsActivityBars(totals) {
  const mode = $("activityBarsPeriod")?.value || "monthly";
  const now = new Date(); now.setHours(0,0,0,0);
  const bars = [];
  if (mode === "monthly") {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const daysInMonth = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate();
    const count = Math.ceil(daysInMonth/7);
    for (let i=0; i<count; i++) {
      const from = new Date(first); from.setDate(i*7+1);
      const to = new Date(first); to.setDate(Math.min((i+1)*7, daysInMonth));
      let mins = 0;
      for (let d=new Date(from); d<=to && d<=now; d.setDate(d.getDate()+1)) mins += totals.get(dateKey(d)) || 0;
      bars.push({label:`W${i+1}`, detail:`Week ${i+1}`, minutes:mins});
    }
    $("activityBarsTitle").textContent = `Monthly activity · ${now.toLocaleDateString(undefined,{month:"long",year:"numeric"})}`;
  } else if (mode === "yearly") {
    for (let i=11; i>=0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth()-i, 1);
      const last = new Date(d.getFullYear(),d.getMonth()+1,0);
      let mins = 0;
      for (let day=new Date(d); day<=last && day<=now; day.setDate(day.getDate()+1)) mins += totals.get(dateKey(day)) || 0;
      bars.push({label:d.toLocaleDateString(undefined,{month:"short"}), detail:d.toLocaleDateString(undefined,{month:"long",year:"numeric"}), minutes:mins});
    }
    $("activityBarsTitle").textContent = "Past 12 months · monthly activity";
  } else {
    const years = [...totals.keys()].map(k=>Number(k.slice(0,4))).filter(Number.isFinite);
    const firstYear = years.length ? Math.min(...years) : now.getFullYear();
    for (let year=firstYear; year<=now.getFullYear(); year++) {
      let mins = 0;
      for (const [key,value] of totals) if (Number(key.slice(0,4))===year) mins += value;
      bars.push({label:String(year), detail:String(year), minutes:mins});
    }
    $("activityBarsTitle").textContent = "Yearly activity · total study time by year";
  }
  const max = Math.max(60,...bars.map(b=>b.minutes));
  const minWidth = mode === "allYears" ? 76 : mode === "yearly" ? 62 : 58;
  $("analyticsActivityChart").style.setProperty("--bar-min-width", `${minWidth}px`);
  $("analyticsActivityChart").innerHTML = bars.map(b => {
    const height = Math.max(b.minutes ? 5 : 2, Math.round(b.minutes/max*100));
    return `<div class="day-column"><span class="bar-value">${b.minutes ? safe(durationText(b.minutes)) : ""}</span><div class="bar-track"><div class="bar-fill" style="height:${height}%" title="${safe(b.detail)}: ${safe(durationText(b.minutes))}"></div></div><span class="day-label">${safe(b.label)}</span></div>`;
  }).join("");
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

  renderActivityHeatmap(totals);
  renderAnalyticsActivityBars(totals);

  const subjects = new Map();
  logs.forEach(x => { const name=(x.subject||"Unspecified").trim()||"Unspecified"; subjects.set(name,(subjects.get(name)||0)+(Number(x.durationMinutes)||0)); });
  const sorted=[...subjects.entries()].sort((a,b)=>b[1]-a[1]), sum=sorted.reduce((a,x)=>a+x[1],0);
  $("analyticsSubjectBreakdown").innerHTML = sorted.length ? sorted.map(([name,mins]) => `<div class="subject-row" style="${subjectStyle(name)}"><div class="subject-meta"><strong><span class="subject-dot"></span>${safe(name)}</strong><span>${safe(durationText(mins))}</span></div><div class="subject-track"><div class="subject-fill" style="width:${sum?mins/sum*100:0}%"></div></div></div>`).join("") : '<p class="muted">Log a study session to see your subject breakdown.</p>';
}
$("calendarPrev").addEventListener("click",()=>{calendarCursor.setMonth(calendarCursor.getMonth()-1);renderPlannerCalendar();});
$("calendarNext").addEventListener("click",()=>{calendarCursor.setMonth(calendarCursor.getMonth()+1);renderPlannerCalendar();});
$("plannerCalendarGrid").addEventListener("click",e=>{const b=e.target.closest("[data-calendar-date]");if(b)showCalendarDate(b.dataset.calendarDate);});
$("heatmapPeriod").addEventListener("change",()=>{const totals=new Map();logs.forEach(x=>{const k=normalizeStudyDate(x.date);if(k)totals.set(k,(totals.get(k)||0)+Math.max(0,Number(x.durationMinutes)||0));});renderActivityHeatmap(totals);$("activityDayDetails").textContent="Select a day to see its study sessions and total time.";});
$("activityBarsPeriod").addEventListener("change",()=>{const totals=new Map();logs.forEach(x=>{const k=normalizeStudyDate(x.date);if(k)totals.set(k,(totals.get(k)||0)+Math.max(0,Number(x.durationMinutes)||0));});renderAnalyticsActivityBars(totals);});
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


// ---------------- Private Notes + Shared Resources ----------------
const RESOURCES_OWNER_UID = "Lf6ThTeQzvfDlgSs5sfqgTejOQy2";
const sharedResourcesRef = doc(db, "sharedResources", "main");
let sharedResourceHTML = "";
let editingSharedResources = false;

function sanitizeRichHTML(input) {
  const parsed = new DOMParser().parseFromString(String(input || ""), "text/html");
  const allowed = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "H2", "H3", "UL", "OL", "LI", "A", "BLOCKQUOTE"]);
  const cleanNode = node => {
    [...node.childNodes].forEach(child => {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); return; }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      if (!allowed.has(child.tagName)) {
        cleanNode(child);
        child.replaceWith(...child.childNodes);
        return;
      }
      const href = child.tagName === "A" ? child.getAttribute("href") : null;
      [...child.attributes].forEach(a => child.removeAttribute(a.name));
      if (child.tagName === "A" && href) {
        try {
          const u = new URL(href, location.href);
          if (u.protocol === "https:" || u.protocol === "http:") {
            child.setAttribute("href", u.href);
            child.setAttribute("target", "_blank");
            child.setAttribute("rel", "noopener noreferrer");
          }
        } catch (_) {}
      }
      cleanNode(child);
    });
  };
  cleanNode(parsed.body);
  return parsed.body.innerHTML;
}
function plainTextFromHTML(html) {
  const d = new DOMParser().parseFromString(String(html || ""), "text/html");
  return (d.body.textContent || "").trim();
}
function editorCommand(editorId, command, value = null) {
  const editor = $(editorId);
  if (!editor || editor.contentEditable !== "true") return;
  editor.focus();
  if (command === "createLink") {
    const raw = prompt("Enter a link beginning with https:// or http://");
    if (!raw) return;
    try {
      const url = new URL(raw.trim());
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error("Unsupported protocol");
      document.execCommand("createLink", false, url.href);
    } catch (_) { alert("Please enter a valid HTTP or HTTPS link."); }
    return;
  }
  document.execCommand(command, false, value);
}
document.querySelectorAll(".rich-toolbar").forEach(toolbar => {
  toolbar.addEventListener("click", event => {
    const button = event.target.closest("[data-command]");
    if (button) editorCommand(toolbar.dataset.editor, button.dataset.command, button.dataset.value || null);
  });
});

// Notes: each document is private to its ownerUid.
let viewedNoteId = null;
function showNotesList() { $("notesListPage").hidden = false; $("noteEditorPage").hidden = true; $("noteViewPage").hidden = true; }
function showNoteEditor() { $("notesListPage").hidden = true; $("noteViewPage").hidden = true; $("noteEditorPage").hidden = false; $("noteTitle").focus(); }
function showNoteView(note) {
  viewedNoteId = note.id;
  $("notesListPage").hidden = true; $("noteEditorPage").hidden = true; $("noteViewPage").hidden = false;
  $("noteViewTitle").textContent = note.title || "Untitled note";
  const date = note.updatedAt?.seconds ? new Date(note.updatedAt.seconds * 1000).toLocaleString() : "Saved note";
  $("noteViewMeta").textContent = `${note.subject || "Uncategorised"} · ${date}`;
  $("noteViewTags").innerHTML = (note.tags || []).map(t => `<span class="note-tag">${safe(t)}</span>`).join("");
  const html = note.contentHtml ? sanitizeRichHTML(note.contentHtml) : `<p>${safe(note.content || "").replace(/\n/g, "<br>")}</p>`;
  $("noteViewContent").innerHTML = html || '<p class="muted">This note is empty.</p>';
}
function clearNoteEditor() {
  editingNoteId = null;
  $("noteTitle").value = ""; $("noteSubject").value = ""; $("noteTags").value = ""; $("noteContent").innerHTML = "";
  $("noteEditorHeading").textContent = "Create a note"; $("saveNoteButton").textContent = "Save Note";
}
function renderNotes() {
  const search = $("noteSearch").value.trim().toLowerCase();
  const filtered = notes.filter(n => [n.title, n.subject, n.content, n.contentHtml, ...(n.tags || [])].join(" ").toLowerCase().includes(search))
    .sort((a,b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
  $("noteCount").textContent = `${notes.length} ${notes.length === 1 ? "note" : "notes"}`;
  $("noteList").innerHTML = filtered.length ? filtered.map(n => {
    const preview = n.contentHtml ? plainTextFromHTML(n.contentHtml) : (n.content || "");
    return `<article class="note-card"><div class="note-card-head"><div><h4>${safe(n.title || "Untitled note")}</h4><div class="card-meta"><span class="subject-dot" style="${subjectStyle(n.subject)}"></span>${safe(n.subject || "Uncategorised")} · ${safe(n.updatedAt?.seconds ? new Date(n.updatedAt.seconds*1000).toLocaleDateString() : "Saved")}</div></div><div class="note-card-actions"><button type="button" data-note-view="${safe(n.id)}">View</button><button type="button" data-note-edit="${safe(n.id)}">Edit</button><button type="button" class="danger" data-note-delete="${safe(n.id)}">Delete</button></div></div><p class="note-preview">${safe(preview).slice(0,350)}</p>${(n.tags || []).length ? `<div class="note-tags">${n.tags.map(t => `<span class="note-tag">${safe(t)}</span>`).join("")}</div>` : ""}</article>`;
  }).join("") : '<div class="empty"><p class="muted">No notes found. Create a new note to get started.</p></div>';
}
function listenToNotes(user) {
  if (stopNoteListening) stopNoteListening();
  const q = query(collection(db, "notes"), where("ownerUid", "==", user.uid));
  stopNoteListening = onSnapshot(q, snap => {
    notes = snap.docs.map(d => ({ id: d.id, ...d.data() })); renderNotes();
  }, err => { console.error("Notes listener:", err); message("noteStatus", `Could not load notes (${err.code || err.message}). Check Firestore rules.`, "error"); });
}
$("newNoteButton").addEventListener("click", () => { clearNoteEditor(); showNoteEditor(); });
$("backToNotesButton").addEventListener("click", () => { clearNoteEditor(); showNotesList(); });
$("cancelNoteButton").addEventListener("click", () => { clearNoteEditor(); showNotesList(); });
$("noteSearch").addEventListener("input", renderNotes);
$("saveNoteButton").addEventListener("click", async () => {
  if (!currentUser) return;
  const title = $("noteTitle").value.trim(), subject = $("noteSubject").value.trim();
  const contentHtml = sanitizeRichHTML($("noteContent").innerHTML);
  const content = plainTextFromHTML(contentHtml);
  if (!title || !subject || !content) return message("noteStatus", "Please enter a title, subject and note content.", "error");
  const tags = $("noteTags").value.split(",").map(x => x.trim()).filter(Boolean).slice(0, 12);
  const data = { ownerUid: currentUser.uid, title, subject, tags, content, contentHtml, updatedAt: serverTimestamp() };
  $("saveNoteButton").disabled = true;
  try {
    if (editingNoteId) await updateDoc(doc(db, "notes", editingNoteId), data);
    else await addDoc(collection(db, "notes"), { ...data, createdAt: serverTimestamp() });
    message("noteStatus", "Note saved successfully.", "success"); clearNoteEditor(); showNotesList();
  } catch (err) { console.error(err); message("noteStatus", `Could not save note (${err.code || err.message}).`, "error"); }
  finally { $("saveNoteButton").disabled = false; }
});
$("noteList").addEventListener("click", async event => {
  const view = event.target.closest("[data-note-view]"), edit = event.target.closest("[data-note-edit]"), del = event.target.closest("[data-note-delete]");
  if (view) { const n = notes.find(x => x.id === view.dataset.noteView); if (n) showNoteView(n); }
  if (edit) {
    const n = notes.find(x => x.id === edit.dataset.noteEdit); if (!n) return;
    editingNoteId = n.id; $("noteTitle").value = n.title || ""; $("noteSubject").value = n.subject || "";
    $("noteTags").value = (n.tags || []).join(", ");
    // Legacy plain-text notes remain editable after the rich-text upgrade.
    $("noteContent").innerHTML = n.contentHtml ? sanitizeRichHTML(n.contentHtml) : `<p>${safe(n.content || "").replace(/\n/g, "<br>")}</p>`;
    $("noteEditorHeading").textContent = "Edit note"; $("saveNoteButton").textContent = "Update Note"; showNoteEditor();
  }
  if (del) {
    const n = notes.find(x => x.id === del.dataset.noteDelete); if (!n || !confirm(`Delete note: ${n.title}?`)) return;
    try { await deleteDoc(doc(db, "notes", n.id)); }
    catch (err) { message("noteStatus", `Could not delete note (${err.code || err.message}).`, "error"); }
  }
});

$("backFromNoteViewButton").addEventListener("click", showNotesList);
$("editViewedNoteButton").addEventListener("click", () => {
  const n = notes.find(x => x.id === viewedNoteId); if (!n) return showNotesList();
  editingNoteId = n.id; $("noteTitle").value = n.title || ""; $("noteSubject").value = n.subject || "";
  $("noteTags").value = (n.tags || []).join(", ");
  $("noteContent").innerHTML = n.contentHtml ? sanitizeRichHTML(n.contentHtml) : `<p>${safe(n.content || "").replace(/\n/g, "<br>")}</p>`;
  $("noteEditorHeading").textContent = "Edit note"; $("saveNoteButton").textContent = "Update Note"; showNoteEditor();
});

// Resources: one shared document at /sharedResources/main.
function setResourceEditMode(enabled) {
  const owner = currentUser?.uid === RESOURCES_OWNER_UID;
  editingSharedResources = !!enabled && owner;
  $("sharedResourcesContent").contentEditable = editingSharedResources ? "true" : "false";
  $("resourcesToolbar").hidden = !editingSharedResources;
  $("resourceEditActions").hidden = !editingSharedResources;
  $("editResourcesButton").hidden = !owner || editingSharedResources;
  $("resourceAccessLabel").textContent = owner ? "Document owner" : "View only";
}
function listenToResources() {
  if (stopResourceListening) stopResourceListening();
  stopResourceListening = onSnapshot(sharedResourcesRef, snap => {
    const data = snap.exists() ? snap.data() : {};
    sharedResourceHTML = data.contentHtml || data.content || "<h2>Welcome to the Study Resources Library</h2><p>The shared study document is ready for its owner to add resources.</p>";
    if (!editingSharedResources) $("sharedResourcesContent").innerHTML = sanitizeRichHTML(sharedResourceHTML);
    setResourceEditMode(editingSharedResources);
  }, err => {
    console.error("Shared resources listener:", err);
    const uidMismatch = currentUser?.uid !== RESOURCES_OWNER_UID;
    const detail = uidMismatch ? ` Signed-in account UID does not match the configured owner UID (${RESOURCES_OWNER_UID}).` : " Your account matches the configured owner, so publish the latest Firestore rules from firestore.rules in Firebase Console > Firestore Database > Rules.";
    message("resourceStatus", `Could not load shared resources (${err.code || err.message}).${detail}`, "error");
  });
}
$("editResourcesButton").addEventListener("click", () => {
  if (currentUser?.uid !== RESOURCES_OWNER_UID) return;
  $("sharedResourcesContent").innerHTML = sanitizeRichHTML(sharedResourceHTML);
  setResourceEditMode(true);
});
$("cancelResourcesButton").addEventListener("click", () => {
  $("sharedResourcesContent").innerHTML = sanitizeRichHTML(sharedResourceHTML);
  setResourceEditMode(false); message("resourceStatus", "Changes discarded.");
});
$("saveResourcesButton").addEventListener("click", async () => {
  if (currentUser?.uid !== RESOURCES_OWNER_UID) return message("resourceStatus", "You are not authorised to edit this document.", "error");
  const contentHtml = sanitizeRichHTML($("sharedResourcesContent").innerHTML);
  $("saveResourcesButton").disabled = true;
  try {
    await setDoc(sharedResourcesRef, { contentHtml, updatedAt: serverTimestamp(), updatedBy: currentUser.uid }, { merge: true });
    sharedResourceHTML = contentHtml; setResourceEditMode(false);
    $("sharedResourcesContent").innerHTML = sanitizeRichHTML(contentHtml);
    message("resourceStatus", "Shared Resources document published.", "success");
  } catch (err) { console.error(err); message("resourceStatus", `Could not publish changes (${err.code || err.message}).`, "error"); }
  finally { $("saveResourcesButton").disabled = false; }
});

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
    stopListening = null; if (stopTaskListening) stopTaskListening(); stopTaskListening = null; if(stopNoteListening)stopNoteListening(); stopNoteListening=null; if(stopResourceListening)stopResourceListening(); stopResourceListening=null; logs = []; tasks = []; notes=[]; resources=[]; sharedResourceHTML=""; editingSharedResources=false;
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
    listenToResources();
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
