import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// Firebase web configuration for Study Planner.
const firebaseConfig = {
  apiKey: "AIzaSyBR4jKkh5hxI7GUVhWi3CyF_sJZNPQf6bo",
  authDomain: "study-planner-86519.firebaseapp.com",
  projectId: "study-planner-86519",
  storageBucket: "study-planner-86519.firebasestorage.app",
  messagingSenderId: "1018465591088",
  appId: "1:1018465591088:web:6a9225fe8bac0b024972f5",
  measurementId: "G-RJTCPQ2K6C"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const authView = document.querySelector("#authView");
const appView = document.querySelector("#appView");
const authForm = document.querySelector("#authForm");
const emailInput = document.querySelector("#email");
const passwordInput = document.querySelector("#password");
const rememberMe = document.querySelector("#rememberMe");
const rememberRow = document.querySelector("#rememberRow");
const forgotPassword = document.querySelector("#forgotPassword");
const submitButton = document.querySelector("#submitButton");
const statusMessage = document.querySelector("#statusMessage");
const formTitle = document.querySelector("#formTitle");
const formSubtitle = document.querySelector("#formSubtitle");
const formEyebrow = document.querySelector("#formEyebrow");
const switchPrompt = document.querySelector("#switchPrompt");
const switchMode = document.querySelector("#switchMode");
const userEmail = document.querySelector("#userEmail");
const logoutButton = document.querySelector("#logoutButton");
const themeToggle = document.querySelector("#themeToggle");

// Firestore connection status is added dynamically so the existing HTML layout
// does not need to be changed for this first database test.
const databaseStatus = document.createElement("p");
databaseStatus.setAttribute("role", "status");
databaseStatus.style.cssText = [
  "margin: 14px 0 0",
  "font-size: 0.9rem",
  "color: var(--muted, #667085)"
].join(";");
databaseStatus.textContent = "Database connection will be checked after sign-in.";

if (appView) {
  appView.appendChild(databaseStatus);
}

let mode = "login";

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
  const code = error?.code || "";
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
  return messages[code] || "Something went wrong. Please try again.";
}

switchMode.addEventListener("click", () => {
  setMode(mode === "login" ? "register" : "login");
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage("");
  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (!email || !password) {
    showMessage("Enter your email address and password.");
    return;
  }

  setBusy(true);
  try {
    if (mode === "register") {
      // New accounts use persistent sign-in by default.
      await setPersistence(auth, browserLocalPersistence);
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      // Remember me = persist across browser restarts.
      // Unchecked = keep the sign-in only for this browser session.
      await setPersistence(
        auth,
        rememberMe.checked ? browserLocalPersistence : browserSessionPersistence
      );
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
  } catch (error) {
    showMessage(friendlyError(error));
  }
});

logoutButton.addEventListener("click", async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Sign-out error:", error);
  }
});

async function ensureUserProfile(user) {
  const profileRef = doc(db, "users", user.uid);
  const profileSnapshot = await getDoc(profileRef);

  const profileData = {
    uid: user.uid,
    email: user.email || "",
    lastLoginAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  // Set createdAt only when this is the user's first profile document.
  if (!profileSnapshot.exists()) {
    profileData.createdAt = serverTimestamp();
  }

  await setDoc(profileRef, profileData, { merge: true });
}

onAuthStateChanged(auth, async (user) => {
  if (user) {
    authView.hidden = true;
    appView.hidden = false;
    userEmail.textContent = user.email || "Student";
    databaseStatus.textContent = "Connecting to your private database…";

    try {
      await ensureUserProfile(user);
      databaseStatus.textContent = "Your private database is connected.";
      databaseStatus.style.color = "#16803c";
      console.info("Firestore profile connection successful.");
    } catch (error) {
      databaseStatus.textContent =
        "Your login works, but the database connection needs attention. Please check the browser console.";
      databaseStatus.style.color = "#b42318";
      console.error("Firestore profile error:", error);
    }
  } else {
    appView.hidden = true;
    authView.hidden = false;
    setBusy(false);
  }
});

// Theme preference is stored locally on this device.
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

setMode("login");
