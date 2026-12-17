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

const $ = (selector) => document.querySelector(selector);
const authView = $("#authView");
const appView = $("#appView");
const authForm = $("#authForm");
const emailInput = $("#email");
const passwordInput = $("#password");
const rememberMe = $("#rememberMe");
const rememberRow = $("#rememberRow");
const forgotPassword = $("#forgotPassword");
const submitButton = $("#submitButton");
const statusMessage = $("#statusMessage");
const formTitle = $("#formTitle");
const formSubtitle = $("#formSubtitle");
const formEyebrow = $("#formEyebrow");
const switchPrompt = $("#switchPrompt");
const switchMode = $("#switchMode");
const userEmail = $("#userEmail");
const logoutButton = $("#logoutButton");
const themeToggle = $("#themeToggle");

let mode = "login";
let currentUser = null;
let unsubscribeLogs = null;
let studyLogs = [];
let editingId = null;
let timerInterval = null;
let timerStartedAt = null;
let elapsedBeforePause = 0;
let timerRunning = false;

function showMessage(message, type = "error") {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("success", type === "success");
}
function setBusy(busy) {
  submitButton.disabled = busy;
  submitButton.textContent = busy ? "Please wait…" : (mode === "login" ? "Sign in" : "Create account");
}
function setMode(nextMode) {
  mode = nextMode;
  const isLogin = mode === "login";
  formEyebrow.textContent = isLogin ? "WELCOME BACK" : "GET STARTED";
  formTitle.textContent = isLogin ? "Sign in" : "Create account";
  formSubtitle.textContent = isLogin
    ? "Sign in to continue to your study space."
    : "Create your personal Study Planner account.";
  submitButton.textContent = isLogin ? "Sign in" : "Create account";
  switchPrompt.textContent = isLogin ? "Don't have an account?" : "Already have an account?";
  switchMode.textContent = isLogin ? "Create account" : "Sign in";
  rememberRow.hidden = !isLogin;
  forgotPassword.hidden = !isLogin;
  passwordInput.autocomplete = isLogin ? "current-password" : "new-password";
  showMessage("");
}
function friendlyError(error) {
  const messages = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/missing-password": "Please enter your password.",
    "auth/weak-password": "Choose a password with at least 6 characters.",
    "auth/email-already-in-use": "An account already exists for this email. Try signing in.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/too-many-requests": "Too many attempts. Please wait a little and try again.",
    "auth/network-request-failed": "Network error. Check your internet connection.",
    "auth/operation-not-allowed": "Email/Password sign-in is not enabled in Firebase Authentication."
  };
  return messages[error?.code] || error?.message || "Something went wrong. Please try again.";
}

switchMode.addEventListener("click", () => setMode(mode === "login" ? "register" : "login"));
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !password) return showMessage("Enter your email address and password.");
  setBusy(true);
  try {
    if (mode === "register") {
      await setPersistence(auth, browserLocalPersistence);
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await setPersistence(auth, rememberMe.checked ? browserLocalPersistence : browserSessionPersistence);
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    showMessage(friendlyError(error));
    setBusy(false);
  }
});
forgotPassword.addEventListener("click", async () => {
  const email = emailInput.value.trim();
  if (!email) {
    showMessage("Enter your email address first, then select Forgot password.");
    emailInput.focus();
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    showMessage("If an account exists for that address, a password-reset email has been sent.", "success");
  } catch (error) { showMessage(friendlyError(error)); }
});
logoutButton.addEventListener("click", async () => {
  try { await signOut(auth); } catch (error) { console.error("Sign-out error:", error); }
});

async function ensureUserProfile(user) {
  const profileRef = doc(db, "users", user.uid);
  const snapshot = await getDoc(profileRef);
  const data = {
    uid: user.uid, email: user.email || "",
    lastLoginAt: serverTimestamp(), updatedAt: serverTimestamp()
  };
  if (!snapshot.exists()) data.createdAt = serverTimestamp();
  await setDoc(profileRef, data, { merge: true });
}

function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}
function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}
function formatDate(dateString) {
  if (!dateString) return "—";
  return new Date(`${dateString}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric", month: "short", year: "numeric"
  });
}
function setLogStatus(message, kind = "") {
  const el = $("#logStatus");
  el.textContent = message;
  el.className = `log-status ${kind}`.trim();
}
function resetLogForm() {
  editingId = null;
  $("#logForm").reset();
  $("#studyDate").value = localDateString();
  $("#durationHours").value = "1";
  $("#durationMinutes").value = "0";
  $("#logFormTitle").textContent = "Add a study session";
  $("#saveLogButton").textContent = "Save session";
  $("#cancelEditButton").hidden = true;
}
function renderLogs() {
  const list = $("#studyLogList");
  const totalMinutes = studyLogs.reduce((sum, item) => sum + (Number(item.durationMinutes) || 0), 0);
  $("#sessionCount").textContent = String(studyLogs.length);
  $("#totalStudyTime").textContent = formatDuration(totalMinutes);
  if (!studyLogs.length) {
    list.innerHTML = `<div class="empty-state"><div class="empty-icon">◷</div><h3>No study sessions yet</h3><p>Add a manual entry or complete a timer session to start your study history.</p></div>`;
    return;
  }
  const sorted = [...studyLogs].sort((a, b) => (b.date || "").localeCompare(a.date || "") ||
    ((b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
  list.innerHTML = sorted.map((item) => `
    <article class="log-row">
      <div class="log-date">${escapeHtml(formatDate(item.date))}</div>
      <div class="log-main">
        <strong>${escapeHtml(item.subject || "Untitled subject")}</strong>
        <span>${escapeHtml(item.topic || item.studyType || "Study session")}</span>
      </div>
      <div class="log-duration">${escapeHtml(formatDuration(Number(item.durationMinutes) || 0))}</div>
      <div class="log-actions">
        <button type="button" class="small-button" data-edit="${escapeHtml(item.id)}">Edit</button>
        <button type="button" class="small-button danger-text" data-delete="${escapeHtml(item.id)}">Delete</button>
      </div>
    </article>`).join("");
}
function loadStudyLogs(user) {
  if (unsubscribeLogs) unsubscribeLogs();
  const logsQuery = query(collection(db, "studyLogs"), where("ownerUid", "==", user.uid));
  unsubscribeLogs = onSnapshot(logsQuery, (snapshot) => {
    studyLogs = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderLogs();
    setLogStatus("Your study log is synced.", "success");
  }, (error) => {
    console.error("Study log loading error:", error);
    setLogStatus("Couldn't load study sessions. Check Firestore rules and your connection.", "error");
  });
}

$("#studyDate").value = localDateString();
$("#logForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const hours = Number($("#durationHours").value || 0);
  const minutes = Number($("#durationMinutes").value || 0);
  const durationMinutes = hours * 60 + minutes;
  const subject = $("#subject").value.trim();
  const date = $("#studyDate").value;
  if (!subject) return setLogStatus("Please enter a subject.", "error");
  if (!date) return setLogStatus("Please choose a study date.", "error");
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || minutes < 0 || minutes > 59 || durationMinutes < 1) {
    return setLogStatus("Enter a valid duration greater than zero (minutes must be 0–59).", "error");
  }
  const payload = {
    ownerUid: currentUser.uid,
    date,
    subject,
    topic: $("#topic").value.trim(),
    studyType: $("#studyType").value,
    durationMinutes,
    updatedAt: serverTimestamp()
  };
  try {
    if (editingId) {
      await updateDoc(doc(db, "studyLogs", editingId), payload);
      setLogStatus("Study session updated.", "success");
    } else {
      await addDoc(collection(db, "studyLogs"), { ...payload, createdAt: serverTimestamp() });
      setLogStatus("Study session saved to your account.", "success");
    }
    resetLogForm();
  } catch (error) {
    console.error("Saving study session failed:", error);
    setLogStatus("Couldn't save this session. Check Firestore rules and try again.", "error");
  }
});
$("#cancelEditButton").addEventListener("click", resetLogForm);
$("#studyLogList").addEventListener("click", async (event) => {
  const editButton = event.target.closest("[data-edit]");
  const deleteButton = event.target.closest("[data-delete]");
  if (editButton) {
    const item = studyLogs.find((entry) => entry.id === editButton.dataset.edit);
    if (!item) return;
    editingId = item.id;
    $("#studyDate").value = item.date || localDateString();
    $("#subject").value = item.subject || "";
    $("#topic").value = item.topic || "";
    $("#studyType").value = item.studyType || "";
    $("#durationHours").value = String(Math.floor((item.durationMinutes || 0) / 60));
    $("#durationMinutes").value = String((item.durationMinutes || 0) % 60);
    $("#logFormTitle").textContent = "Edit study session";
    $("#saveLogButton").textContent = "Update session";
    $("#cancelEditButton").hidden = false;
    $("#logForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (deleteButton) {
    const item = studyLogs.find((entry) => entry.id === deleteButton.dataset.delete);
    if (!item || !confirm(`Delete the study session for ${item.subject}?`)) return;
    try {
      await deleteDoc(doc(db, "studyLogs", item.id));
      setLogStatus("Study session deleted.", "success");
    } catch (error) {
      console.error("Deleting study session failed:", error);
      setLogStatus("Couldn't delete this session. Please try again.", "error");
    }
  }
});

function timerElapsed() {
  return elapsedBeforePause + (timerRunning && timerStartedAt ? Date.now() - timerStartedAt : 0);
}
function renderTimer() {
  const seconds = Math.floor(timerElapsed() / 1000);
  const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
  const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  $("#timerDisplay").textContent = `${h}:${m}:${s}`;
}
function stopTimerInterval() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}
$("#startTimerButton").addEventListener("click", () => {
  if (timerRunning) return;
  timerRunning = true;
  timerStartedAt = Date.now();
  timerInterval = setInterval(renderTimer, 250);
  $("#startTimerButton").hidden = true;
  $("#pauseTimerButton").hidden = false;
  $("#stopTimerButton").disabled = false;
  $("#timerState").textContent = "Timer running";
});
$("#pauseTimerButton").addEventListener("click", () => {
  if (!timerRunning) return;
  elapsedBeforePause = timerElapsed();
  timerRunning = false;
  timerStartedAt = null;
  stopTimerInterval();
  renderTimer();
  $("#startTimerButton").hidden = false;
  $("#startTimerButton").textContent = "Resume";
  $("#pauseTimerButton").hidden = true;
  $("#timerState").textContent = "Paused";
});
$("#stopTimerButton").addEventListener("click", () => {
  const totalSeconds = Math.floor(timerElapsed() / 1000);
  stopTimerInterval();
  timerRunning = false;
  timerStartedAt = null;
  const totalMinutes = Math.max(1, Math.round(totalSeconds / 60));
  elapsedBeforePause = 0;
  renderTimer();
  $("#startTimerButton").hidden = false;
  $("#startTimerButton").textContent = "Start";
  $("#pauseTimerButton").hidden = true;
  $("#stopTimerButton").disabled = true;
  $("#timerState").textContent = "Session stopped — review and save below";
  $("#studyDate").value = localDateString();
  $("#durationHours").value = String(Math.floor(totalMinutes / 60));
  $("#durationMinutes").value = String(totalMinutes % 60);
  $("#logForm").scrollIntoView({ behavior: "smooth", block: "center" });
  $("#subject").focus();
  setLogStatus(`Timer captured ${formatDuration(totalMinutes)}. Add the subject and save the session.`, "success");
});

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.textContent = theme === "dark" ? "☀" : "☾";
  themeToggle.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
}
const savedTheme = localStorage.getItem("studyPlannerTheme");
const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
applyTheme(savedTheme || (systemDark ? "dark" : "light"));
themeToggle.addEventListener("click", () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("studyPlannerTheme", nextTheme);
  applyTheme(nextTheme);
});

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    authView.hidden = true;
    appView.hidden = false;
    userEmail.textContent = user.email || "Student";
    $("#databaseStatus").textContent = "Connecting to your private database…";
    try {
      await ensureUserProfile(user);
      $("#databaseStatus").textContent = "Your private database is connected.";
      $("#databaseStatus").className = "database-status success";
      loadStudyLogs(user);
    } catch (error) {
      console.error("Firestore profile error:", error);
      $("#databaseStatus").textContent = "Your login works, but the database connection needs attention.";
      $("#databaseStatus").className = "database-status error";
    }
  } else {
    if (unsubscribeLogs) unsubscribeLogs();
    unsubscribeLogs = null;
    studyLogs = [];
    currentUser = null;
    appView.hidden = true;
    authView.hidden = false;
    setBusy(false);
  }
});
setMode("login");
