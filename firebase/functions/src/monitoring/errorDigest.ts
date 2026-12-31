import * as admin from "firebase-admin";
import {Timestamp} from "firebase-admin/firestore";
import {createHash} from "node:crypto";
import {logger, onSchedule} from "../logging/log";
import {RESEND_API_KEY, sendEmail} from "./email";

/**
 * Error emails for developers (Sharnya, 31 Dec 2026). Runs every hour and reads what's new
 * since the last run: app errors (clientLogs, level error) and server crashes (serverErrors).
 * Each kind of error has a signature (where + message, numbers ignored).
 *
 *  - At once: a server crash never seen before, or any error happening 50+ times in an hour
 *    (at most once every 6 hours per error). These are "very critical".
 *  - At most once a day (from 9 am India time): a summary of errors seen for the first time
 *    since the last summary, sent at the first hourly run that has any.
 *  - Nothing new: no email. Errors already known never email again.
 * The first run only learns what exists already; it emails nothing.
 */

const TO = ["sharnya@humblesolutions.in"];
const STATE = "monitoring/errorDigest";
const SIGNATURES = "errorSignatures";
const FLOOD = 50;
const ALERT_GAP_MS = 6 * 3_600_000;

type Item = {source: "app" | "server"; where: string; message: string; detail: string; at: Date};

const norm = (m: string) => m.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 300);
const sigOf = (i: Item) => createHash("sha256").update(`${i.source}|${i.where}|${norm(i.message)}`).digest("hex").slice(0, 32);
const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"}).format(d);
const istHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23"}).format(d));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"})[c] as string);
const toDate = (v: unknown) => (v instanceof Timestamp ? v.toDate() : v instanceof Date ? v : null);

async function newItems(db: admin.firestore.Firestore, since: Date): Promise<Item[]> {
  const [client, server] = await Promise.all([
    db.collection("clientLogs").where("at", ">", since).orderBy("at").limit(2000).get(),
    db.collection("serverErrors").where("at", ">", since).orderBy("at").limit(2000).get(),
  ]);
  const items: Item[] = [];
  for (const d of client.docs) {
    const x = d.data();
    if (x.level !== "error") continue;
    items.push({source: "app", where: `${x.app ?? "?"}: ${x.context ?? x.page ?? "?"}`, message: String(x.message ?? ""), detail: `${x.page ?? ""}${x.appVersion ? ` · v${x.appVersion}` : ""}${x.uid ? "" : " · signed out"}`, at: toDate(x.at) ?? new Date()});
  }
  for (const d of server.docs) {
    const x = d.data();
    items.push({source: "server", where: `function ${x.fn ?? "?"} (${x.kind ?? "call"})`, message: String(x.message ?? ""), detail: String(x.stack ?? "").split("\n").slice(0, 3).join(" / "), at: toDate(x.at) ?? new Date()});
  }
  return items;
}

function emailBody(title: string, rows: {where: string; message: string; count: number; detail: string; firstSeen: Date}[]) {
  const text = `${title}\n\n` + rows.map((r) => `• ${r.where}\n  ${r.message}\n  ${r.count}× since ${r.firstSeen.toISOString()}${r.detail ? `\n  ${r.detail}` : ""}`).join("\n\n") +
    "\n\nDetails: Firebase console → Firestore → clientLogs / serverErrors, or Cloud Logging (project techno-fluid).";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1a1f2b;max-width:640px"><p><strong>${esc(title)}</strong></p>` +
    rows.map((r) => `<div style="border-top:1px solid #e5e7eb;padding:10px 0"><div style="font-weight:bold">${esc(r.where)}</div><div>${esc(r.message)}</div><div style="color:#5a6172;font-size:12px">${r.count}× since ${esc(r.firstSeen.toISOString())}${r.detail ? ` · ${esc(r.detail)}` : ""}</div></div>`).join("") +
    `<p style="color:#8a90a0;font-size:12px">Details: Firebase console → Firestore → clientLogs / serverErrors, or Cloud Logging (project techno-fluid).</p></div>`;
  return {text, html};
}

export async function runErrorDigest(db: admin.firestore.Firestore, now = new Date(), send = sendEmail): Promise<{seen: number; alerted: number; daily: number}> {
  const stateRef = db.doc(STATE);
  const state = (await stateRef.get()).data() ?? {};
  const firstRun = !state.lastRunAt;
  const since = toDate(state.lastRunAt) ?? new Date(now.getTime() - 30 * 86_400_000);
  const items = await newItems(db, since);

  // Count this run's items per signature.
  const bySig = new Map<string, {item: Item; count: number}>();
  for (const i of items) {
    const s = sigOf(i);
    const g = bySig.get(s);
    if (g) g.count++;
    else bySig.set(s, {item: i, count: 1});
  }

  const alerts: {where: string; message: string; count: number; detail: string; firstSeen: Date}[] = [];
  const batch = db.batch();
  for (const [sig, {item, count}] of bySig) {
    const ref = db.collection(SIGNATURES).doc(sig);
    const prev = (await ref.get()).data();
    const isNew = !prev;
    const firstSeen = toDate(prev?.firstSeen) ?? item.at;
    const lastAlertAt = toDate(prev?.lastAlertAt);
    const critical = !firstRun && ((isNew && item.source === "server") || count >= FLOOD) && (!lastAlertAt || now.getTime() - lastAlertAt.getTime() > ALERT_GAP_MS);
    if (critical) alerts.push({where: item.where, message: item.message, count, detail: item.detail, firstSeen});
    batch.set(ref, {
      source: item.source, where: item.where, message: item.message.slice(0, 1000), detail: item.detail.slice(0, 500),
      firstSeen, lastSeen: item.at, count: Number(prev?.count ?? 0) + count,
      // Waiting for the daily email: new errors, unless the first run or already emailed at once.
      pendingDaily: firstRun ? false : critical ? false : isNew ? true : prev?.pendingDaily === true,
      ...(critical ? {lastAlertAt: now} : {}),
    }, {merge: true});
  }
  await batch.commit();

  if (alerts.length) {
    const {text, html} = emailBody(`Technofluid: ${alerts.length} critical error${alerts.length === 1 ? "" : "s"} just now`, alerts);
    await send({to: TO, subject: `⚠ Technofluid: critical error (${alerts[0]!.where})`, text, html});
  }

  // Once a day after 9 am India time: the new errors that haven't been emailed.
  let daily = 0;
  const today = istDay(now);
  if (!firstRun && istHour(now) >= 9 && state.lastDailyDay !== today) {
    const pending = await db.collection(SIGNATURES).where("pendingDaily", "==", true).limit(100).get();
    if (!pending.empty) {
      const rows = pending.docs.map((d) => {
        const x = d.data();
        return {where: String(x.where ?? ""), message: String(x.message ?? ""), count: Number(x.count ?? 1), detail: String(x.detail ?? ""), firstSeen: toDate(x.firstSeen) ?? now};
      });
      const {text, html} = emailBody(`Technofluid: ${rows.length} new error${rows.length === 1 ? "" : "s"} since yesterday`, rows);
      await send({to: TO, subject: `Technofluid daily errors: ${rows.length} new`, text, html});
      const b = db.batch();
      for (const d of pending.docs) b.set(d.ref, {pendingDaily: false, dailyEmailedAt: now}, {merge: true});
      await b.commit();
      daily = rows.length;
      // The day's one summary is used only when it was actually sent.
      await stateRef.set({lastDailyDay: today}, {merge: true});
    }
  }
  await stateRef.set({lastRunAt: now}, {merge: true});
  return {seen: items.length, alerted: alerts.length, daily};
}

export const errorDigest = onSchedule({schedule: "every 60 minutes", region: "asia-south1", secrets: [RESEND_API_KEY]}, async () => {
  logger.info("Error digest", await runErrorDigest(admin.firestore()));
});
