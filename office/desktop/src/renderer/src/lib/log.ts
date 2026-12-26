// Office app error reporting (26 Dec 2026). Errors still go to the developer console, and
// for a signed-in user they are also saved to the backend-only `clientLogs` collection
// (firestore.rules: write-only, never shown in any app) so developers can see what went
// wrong, for whom and on which version. Read them in the Firebase console (Firestore →
// clientLogs). Nothing here is shown to the person using the app.

import { addDoc, collection, serverTimestamp } from "firebase/firestore";

import { auth, db } from "@/lib/firebase";

type Level = "error" | "warn" | "info";

const HIDDEN = /pass(word)?|secret|token|api[-_]?key|^key$|authorization|otp/i;
const KEEP_DAYS = 30;
const MAX_PER_MINUTE = 20;
const seen = new Map<string, number>();
let sentThisMinute = 0;
let minuteStarted = Date.now();

function describe(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (value instanceof Error) return { name: value.name, message: value.message, ...("code" in value ? { code: (value as { code: unknown }).code } : {}) };
  if (depth > 3) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 10).map((v) => describe(v, depth + 1));
  if (typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, HIDDEN.test(k) ? "[hidden]" : describe(v, depth + 1)]));
  return String(value);
}

function send(level: Level, context: string, details: unknown[]) {
  const user = auth.currentUser;
  if (!user) return;
  const err = details.find((d): d is Error => d instanceof Error);
  const others = details.filter((d) => d !== err);
  const message = (err?.message || (typeof details[0] === "string" ? details[0] : "") || context).slice(0, 1000);
  const key = `${level}|${context}|${message}`;
  const now = Date.now();
  if (now - (seen.get(key) ?? 0) < 60_000) return;
  seen.set(key, now);
  if (now - minuteStarted > 60_000) {
    minuteStarted = now;
    sentThisMinute = 0;
  }
  if (++sentThisMinute > MAX_PER_MINUTE) return;
  let detail = "";
  try {
    detail = others.length ? JSON.stringify(describe(others)).slice(0, 4000) : "";
  } catch {
    detail = "";
  }
  addDoc(collection(db, "clientLogs"), {
    uid: user.uid,
    app: "office",
    level,
    message,
    context: context.slice(0, 200),
    ...(detail ? { detail } : {}),
    ...(err?.stack ? { stack: err.stack.slice(0, 4000) } : {}),
    page: window.location.hash.split("?")[0] || "/",
    appVersion: __APP_VERSION__,
    userAgent: navigator.userAgent.slice(0, 300),
    at: serverTimestamp(),
    expireAt: new Date(now + KEEP_DAYS * 86_400_000),
  }).catch(() => {
    /* never let reporting break the app */
  });
}

/** An error: shown in the console and saved for developers. Use like console.error. */
export function logError(context: string, ...details: unknown[]) {
  console.error(context, ...details);
  send("error", context, details);
}

/** A warning worth keeping (something odd, but the app carried on). */
export function logWarn(context: string, ...details: unknown[]) {
  console.warn(context, ...details);
  send("warn", context, details);
}

/** Reports errors nothing else caught. Call once at start-up. */
export function installErrorReporting() {
  window.addEventListener("error", (e) => logError("Uncaught error", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => logError("Unhandled promise rejection", e.reason));
}
