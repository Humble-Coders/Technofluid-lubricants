import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {createHash} from "node:crypto";
import {onCall} from "../logging/log";

/**
 * Website errors from visitors who aren't signed in (public pages: contact form, login…),
 * 31 Dec 2026. Signed-in users still write clientLogs directly. Saved to clientLogs with
 * uid null; 30 a day per connection and 500 a day in all, past which reports are dropped
 * quietly (an error report must never fail loudly).
 */
const LIMITS = "client_log_limits";
const PER_IP = 30;
const ALL = 500;
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.slice(0, max) : null);

export const logClientError = onCall({region: "us-central1"}, async (request) => {
  const d = (request.data ?? {}) as Record<string, unknown>;
  const message = str(d.message, 1000);
  if (!message) return {ok: true};
  const db = admin.firestore();
  const day = new Date().toISOString().slice(0, 10);
  const ip = typeof request.rawRequest?.ip === "string" ? request.rawRequest.ip : "unknown";
  const mine = db.doc(`${LIMITS}/ip_${createHash("sha256").update(ip).digest("hex").slice(0, 32)}`);
  const all = db.doc(`${LIMITS}/_all`);
  const ok = await db.runTransaction(async (tx) => {
    const [m, a] = await Promise.all([tx.get(mine), tx.get(all)]);
    const n = (s: admin.firestore.DocumentSnapshot) => (s.get("day") === day ? Number(s.get("count") ?? 0) : 0);
    if (n(m) >= PER_IP || n(a) >= ALL) return false;
    tx.set(mine, {day, count: n(m) + 1});
    tx.set(all, {day, count: n(a) + 1});
    return true;
  });
  if (!ok) return {ok: true};
  const level = d.level === "warn" || d.level === "info" ? d.level : "error";
  await db.collection("clientLogs").add({
    uid: request.auth?.uid ?? null,
    app: "website",
    level,
    message,
    context: str(d.context, 200),
    detail: str(d.detail, 4000),
    stack: str(d.stack, 4000),
    page: str(d.page, 300),
    userAgent: str(d.userAgent, 300),
    at: FieldValue.serverTimestamp(),
    expireAt: new Date(Date.now() + 30 * 86_400_000),
  });
  return {ok: true};
});
