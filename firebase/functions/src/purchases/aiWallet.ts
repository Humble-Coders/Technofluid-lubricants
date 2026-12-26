import Anthropic from "@anthropic-ai/sdk";
import {onCall} from "../logging/log";
import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {logger} from "firebase-functions/v2";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {requireRight} from "../auth/rights";
import {currentProjectId} from "../ledger/getHlClient";
import {BILL_MEDIA_TYPES, keyWorks, practiceReading, readBill, readingProblem, type BillMediaType} from "./billReader";

/**
 * Reading supplier bills with AI, paid for by the client on their own Anthropic account
 * (Sharnya, 30 Nov 2026). Anthropic has no API that tells the remaining credit, so the app
 * keeps a WALLET: admin records each recharge (what they added on Anthropic's billing page),
 * every bill read takes off its real cost (from the usage Anthropic reports), and the
 * screen shows the balance and roughly how many more bills it covers.
 *
 *  - aiWallet/main {balanceMicroUsd, rechargedMicroUsd, spentMicroUsd, reads, …}: server-only
 *    writes; Admin + Accounts read it (the New purchase screen shows it).
 *  - aiWalletLedger/{id}: every recharge and every read (models, tokens, cost) — Admin reads.
 *  - aiReadRequests/{requestId}: a retried request returns the first reading, never paid twice.
 *  - The Anthropic key is the client's own, typed into the app by Admin (setAiKey) so they can
 *    change it any time without us (Sharnya, 30 Nov 2026). It's kept in aiSecrets/anthropic,
 *    which NO app can read (rules) — only these functions; screens see only its last 4
 *    characters (on aiWallet/main). The emulators use a practice reader.
 */

export const AI_SECRETS = "aiSecrets";
export const AI_WALLET = "aiWallet";
export const AI_WALLET_LEDGER = "aiWalletLedger";
export const AI_READ_REQUESTS = "aiReadRequests";
const WALLET_DOC = "main";
/** Biggest file we send (Anthropic's limit is larger; a bill photo is far smaller). */
const MAX_BYTES = 8 * 1024 * 1024;

const bad = (message: string, code?: string): never => {
  throw new HttpsError("invalid-argument", message, code ? {code} : undefined);
};

/**
 * The emulators use the practice reader (no key, no cost) — unless AI_REAL_READS=1 is set in
 * firebase/functions/.env.local (emulator only, never committed or deployed) to try real bills
 * with a person's own key on their computer.
 */
const practiceOnly = () => currentProjectId().startsWith("demo-") && process.env.AI_REAL_READS !== "1";

function walletRef(db: admin.firestore.Firestore) {
  return db.collection(AI_WALLET).doc(WALLET_DOC);
}

/**
 * Read a supplier's bill (Admin, Accounts): {requestId, mediaType, data (base64), fileName}
 * → {reading, costMicroUsd, balanceMicroUsd, retried}. Refused when the wallet is empty.
 */
export const readPurchaseDocument = onCall({region: "us-central1", timeoutSeconds: 180, memory: "512MiB"}, async (request) => {
  const caller = await requireRight(request, "purchases");
  const d = (request.data ?? {}) as Record<string, unknown>;
  const requestId = typeof d.requestId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(d.requestId) ? d.requestId : bad("requestId is missing.");
  const mediaType = BILL_MEDIA_TYPES.includes(d.mediaType as BillMediaType) ? (d.mediaType as BillMediaType) : bad("Use a photo (JPG, PNG, WEBP) or a PDF of the bill.");
  const data = typeof d.data === "string" && /^[A-Za-z0-9+/=\s]+$/.test(d.data.slice(0, 200)) ? d.data.replace(/\s+/g, "") : bad("The file couldn't be read.");
  const bytes = Math.floor((data.length * 3) / 4);
  if (bytes > MAX_BYTES) bad("That file is too big (over 8 MB). A clear photo or the PDF from the supplier is enough.");
  const fileName = typeof d.fileName === "string" ? d.fileName.slice(0, 120) : null;
  const db = admin.firestore();

  const prior = (await db.collection(AI_READ_REQUESTS).doc(requestId).get()).data();
  if (prior?.result) return {...prior.result, alreadyDone: true};

  const apiKey = String((await db.collection(AI_SECRETS).doc("anthropic").get()).data()?.apiKey ?? "");
  if (!apiKey) {
    throw new HttpsError("failed-precondition", "The AI key isn't set yet. The Admin adds it once on New purchase → AI key.", {code: "AI_KEY_MISSING"});
  }
  const wallet = (await walletRef(db).get()).data() ?? {};
  const balance = Number(wallet.balanceMicroUsd ?? 0);
  if (balance <= 0) {
    throw new HttpsError("failed-precondition", "The AI credits are used up. Recharge them (New purchase → AI credits → Recharge), then try again.", {code: "AI_CREDITS_LOW"});
  }

  let out: ReturnType<typeof practiceReading>;
  try {
    out = practiceOnly() ? practiceReading() : await readBill(apiKey, mediaType, data);
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      logger.warn("Bill reading failed", {status: e.status, type: e.type, detail: e.message.slice(0, 300)});
      if (e.status === 402 || e.type === "billing_error") {
        throw new HttpsError("failed-precondition", "Anthropic says the AI credit has run out. Recharge it on Anthropic's billing page (AI credits → Recharge), then record the amount here.", {code: "AI_CREDITS_FINISHED"});
      }
      if (e.status === 401 || e.status === 403) throw new HttpsError("failed-precondition", "Anthropic refused the AI key (it may have been deleted or changed). The Admin can enter a new one on New purchase → AI key.", {code: "AI_KEY"});
      if (e.status === 413) bad("That file is too big for the AI to read.");
      if (e.status === 400) bad("The AI couldn't read that file. Try a clearer photo or the PDF.");
      throw new HttpsError("unavailable", "The AI service is busy. Try again in a minute.");
    }
    logger.error("Bill reading failed", {error: String(e)});
    throw new HttpsError("internal", "The bill couldn't be read. Try again.");
  }

  const cost = out.calls.reduce((s, c) => s + c.costMicroUsd, 0);
  const result = {reading: out.reading, costMicroUsd: cost, retried: out.retried, models: out.calls.map((c) => c.model), check: readingProblem(out.reading)};
  const ledgerRef = db.collection(AI_WALLET_LEDGER).doc();
  const after = await db.runTransaction(async (tx) => {
    const w = (await tx.get(walletRef(db))).data() ?? {};
    const next = Number(w.balanceMicroUsd ?? 0) - cost;
    tx.set(
      walletRef(db),
      {balanceMicroUsd: next, spentMicroUsd: FieldValue.increment(cost), reads: FieldValue.increment(1), lastReadAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()},
      {merge: true},
    );
    tx.create(ledgerRef, {
      kind: "READ",
      amountMicroUsd: -cost,
      balanceAfterMicroUsd: next,
      calls: out.calls,
      retried: out.retried,
      fileName,
      mediaType,
      bytes,
      by: {uid: caller.uid, name: caller.name},
      at: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection(AI_READ_REQUESTS).doc(requestId), {result: {...result, balanceMicroUsd: next}, by: caller.uid, at: FieldValue.serverTimestamp()});
    return next;
  });
  return {...result, balanceMicroUsd: after, alreadyDone: false};
});

/**
 * Record a recharge (Admin): what was added on Anthropic's billing page, in US dollars
 * (Anthropic bills in dollars). {requestId, amountUsd, note}.
 */
export const recordAiRecharge = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const d = (request.data ?? {}) as Record<string, unknown>;
  const requestId = typeof d.requestId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(d.requestId) ? d.requestId : bad("requestId is missing.");
  const usd = typeof d.amountUsd === "number" ? d.amountUsd : NaN;
  if (!Number.isFinite(usd) || usd <= 0 || usd > 10_000 || Math.round(usd * 100) !== usd * 100) bad("Enter the dollars added, like 5 or 12.50.");
  const amount = Math.round(usd * 1_000_000);
  const note = typeof d.note === "string" ? d.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const db = admin.firestore();
  const reqRef = db.collection(AI_READ_REQUESTS).doc(`recharge_${requestId}`);
  return db.runTransaction(async (tx) => {
    const prev = (await tx.get(reqRef)).data();
    if (prev) return {...prev.result, alreadyDone: true};
    const w = (await tx.get(walletRef(db))).data() ?? {};
    const next = Number(w.balanceMicroUsd ?? 0) + amount;
    tx.set(
      walletRef(db),
      {balanceMicroUsd: next, rechargedMicroUsd: FieldValue.increment(amount), lastRechargeAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()},
      {merge: true},
    );
    tx.create(db.collection(AI_WALLET_LEDGER).doc(), {
      kind: "RECHARGE",
      amountMicroUsd: amount,
      balanceAfterMicroUsd: next,
      note: note || null,
      by: {uid: caller.uid, name: caller.name},
      at: FieldValue.serverTimestamp(),
    });
    const result = {balanceMicroUsd: next};
    tx.set(reqRef, {result, by: caller.uid, at: FieldValue.serverTimestamp()});
    return {...result, alreadyDone: false};
  });
});

/**
 * Admin sets (or removes) the client's Anthropic key: {apiKey} — or {apiKey: null} to remove.
 * Checked with Anthropic before it's kept. Stored where no app can read it; the screens get
 * only "…last 4" and who set it when.
 */
export const setAiKey = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const d = (request.data ?? {}) as Record<string, unknown>;
  const db = admin.firestore();
  const secretRef = db.collection(AI_SECRETS).doc("anthropic");
  if (d.apiKey === null) {
    await secretRef.delete();
    await walletRef(db).set({keySet: false, keyLast4: null, keySetBy: {uid: caller.uid, name: caller.name}, keySetAt: FieldValue.serverTimestamp()}, {merge: true});
    return {keySet: false};
  }
  const apiKey = typeof d.apiKey === "string" ? d.apiKey.trim() : "";
  if (!/^sk-ant-[A-Za-z0-9_-]{20,200}$/.test(apiKey)) bad("That doesn't look like an Anthropic API key. It starts with sk-ant-. Copy it again from Anthropic's API keys page.");
  if (!practiceOnly()) {
    let ok: boolean;
    try {
      ok = await keyWorks(apiKey);
    } catch (e) {
      logger.warn("Checking the AI key failed", {error: e instanceof Error ? e.message : String(e)});
      throw new HttpsError("unavailable", "Couldn't reach Anthropic to check the key. Try again in a minute.");
    }
    if (!ok) bad("Anthropic doesn't accept that key. Check it was copied completely and hasn't been deleted.");
  }
  await secretRef.set({apiKey, setBy: {uid: caller.uid, name: caller.name}, setAt: FieldValue.serverTimestamp()});
  await walletRef(db).set({keySet: true, keyLast4: apiKey.slice(-4), keySetBy: {uid: caller.uid, name: caller.name}, keySetAt: FieldValue.serverTimestamp()}, {merge: true});
  return {keySet: true, keyLast4: apiKey.slice(-4)};
});
