import Anthropic from "@anthropic-ai/sdk";
import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {defineSecret} from "firebase-functions/params";
import {logger} from "firebase-functions/v2";
import {HttpsError, onCall} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {currentProjectId} from "../ledger/getHlClient";
import {BILL_MEDIA_TYPES, practiceReading, readBill, type BillMediaType} from "./billReader";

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
 *  - The Anthropic key is the Functions secret ANTHROPIC_API_KEY (the client's own key; set by
 *    a person with `firebase functions:secrets:set`). The emulators use a practice reader.
 */

export const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
export const AI_WALLET = "aiWallet";
export const AI_WALLET_LEDGER = "aiWalletLedger";
export const AI_READ_REQUESTS = "aiReadRequests";
const WALLET_DOC = "main";
/** Biggest file we send (Anthropic's limit is larger; a bill photo is far smaller). */
const MAX_BYTES = 8 * 1024 * 1024;

const bad = (message: string, code?: string): never => {
  throw new HttpsError("invalid-argument", message, code ? {code} : undefined);
};

function walletRef(db: admin.firestore.Firestore) {
  return db.collection(AI_WALLET).doc(WALLET_DOC);
}

/**
 * Read a supplier's bill (Admin, Accounts): {requestId, mediaType, data (base64), fileName}
 * → {reading, costMicroUsd, balanceMicroUsd, retried}. Refused when the wallet is empty.
 */
export const readPurchaseDocument = onCall({region: "us-central1", secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 180, memory: "512MiB"}, async (request) => {
  const caller = await requireRole(request, ["admin", "accounts"]);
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

  const wallet = (await walletRef(db).get()).data() ?? {};
  const balance = Number(wallet.balanceMicroUsd ?? 0);
  if (balance <= 0) {
    throw new HttpsError("failed-precondition", "The AI credits are used up. Recharge them (New purchase → AI credits → Recharge), then try again.", {code: "AI_CREDITS_LOW"});
  }

  let out: ReturnType<typeof practiceReading>;
  try {
    out = currentProjectId().startsWith("demo-") ? practiceReading() : await readBill(ANTHROPIC_API_KEY.value(), mediaType, data);
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      logger.warn("Bill reading failed", {status: e.status, type: e.type});
      if (e.status === 402 || e.type === "billing_error") {
        throw new HttpsError("failed-precondition", "Anthropic says the AI credit has run out. Recharge it on Anthropic's billing page (AI credits → Recharge), then record the amount here.", {code: "AI_CREDITS_FINISHED"});
      }
      if (e.status === 401 || e.status === 403) throw new HttpsError("failed-precondition", "The AI key isn't working. Ask Humble Solutions to check it.", {code: "AI_KEY"});
      if (e.status === 413) bad("That file is too big for the AI to read.");
      if (e.status === 400) bad("The AI couldn't read that file. Try a clearer photo or the PDF.");
      throw new HttpsError("unavailable", "The AI service is busy. Try again in a minute.");
    }
    logger.error("Bill reading failed", {error: String(e)});
    throw new HttpsError("internal", "The bill couldn't be read. Try again.");
  }

  const cost = out.calls.reduce((s, c) => s + c.costMicroUsd, 0);
  const result = {reading: out.reading, costMicroUsd: cost, retried: out.retried, models: out.calls.map((c) => c.model)};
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
