// File: frontend/lib/log.ts
// Website error reporting (26 Dec 2026). Errors still go to the browser console, and they are
// also saved to the backend-only `clientLogs` collection (signed out: through the
// logClientError function, errors only, 31 Dec 2026)
// (firestore.rules: write-only, never shown in the app) so developers can see what went
// wrong for whom. Read them in the Firebase console (Firestore → clientLogs).

import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { auth, db, functions } from "@/lib/firebase";

type Level = "error" | "warn" | "info";

const HIDDEN = /pass(word)?|secret|token|api[-_]?key|^key$|authorization|otp/i;
const KEEP_DAYS = 30;
const MAX_PER_MINUTE = 20;
const seen = new Map<string, number>();
let sentThisMinute = 0;
let minuteStarted = Date.now();

/** A safe short text of anything (secrets hidden, long values cut). */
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
  if (typeof window === "undefined") return;
  // Signed out (public pages): only errors, sent through logClientError (31 Dec 2026).
  if (!user && level !== "error") return;
  const err = details.find((d): d is Error => d instanceof Error);
  const others = details.filter((d) => d !== err);
  const message = (err?.message || (typeof details[0] === "string" ? details[0] : "") || context).slice(0, 1000);
  // The same error over and over (a listener retrying) is saved once a minute.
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
  if (!user) {
    httpsCallable(functions, "logClientError")({
      level,
      message,
      context: context.slice(0, 200),
      ...(detail ? { detail } : {}),
      ...(err?.stack ? { stack: err.stack.slice(0, 4000) } : {}),
      page: window.location.pathname,
      userAgent: navigator.userAgent.slice(0, 300),
    }).catch(() => {
      /* never let reporting break the page */
    });
    return;
  }
  addDoc(collection(db, "clientLogs"), {
    uid: user.uid,
    app: "website",
    level,
    message,
    context: context.slice(0, 200),
    ...(detail ? { detail } : {}),
    ...(err?.stack ? { stack: err.stack.slice(0, 4000) } : {}),
    page: window.location.pathname,
    userAgent: navigator.userAgent.slice(0, 300),
    at: serverTimestamp(),
    expireAt: new Date(now + KEEP_DAYS * 86_400_000),
  }).catch(() => {
    /* never let reporting break the page */
  });
}

/** An error: shown in the console and saved for developers. Use like console.error. */
export function logError(context: string, ...details: unknown[]) {
  console.error(context, ...details);
  send("error", context, details);
}

/** A warning worth keeping (something odd, but the page carried on). */
export function logWarn(context: string, ...details: unknown[]) {
  console.warn(context, ...details);
  send("warn", context, details);
}
