import * as crypto from "node:crypto";
import {onCall} from "../logging/log";
import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {logger} from "firebase-functions/v2";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {millisOf, requireRight} from "../auth/rights";
import {SALES} from "../sales/saleModel";
import {
  CANCEL_REASON_TEXT,
  DEFAULT_FREIGHT_HSN,
  EINVOICE_SECRETS,
  EINVOICE_SETTINGS_DOC,
  cancelEwbPayload,
  cancelIrnPayload,
  eInvoiceProblems,
  ewbByIrnPayload,
  irnPayload,
  needsEInvoice,
  notThisInvoice,
  parseEwbResult,
  parseIrnResult,
  portalCode,
  type CancelReason,
  type EInvoiceSettings,
  type EwbInput,
  type SaleForEInvoice,
} from "./model";
import {ApiSathiProvider, FakeEInvoiceProvider, type EInvoiceProvider, type ProviderFailure} from "./providers";

/**
 * GST e-invoice + e-way bill from Office (Sharnya, 22 Dec 2026; live from 1 Jan 2027).
 *
 *  - saveEInvoiceSettings (Admin): the provider, the API key, the taxpayer's GSP API user and
 *    password (kept in einvoiceSecrets — no app can read it back) and the freight code; can test
 *    the connection.
 *  - generateEInvoice ("Make sale invoices"): check a sale; make its IRN (+ e-way bill in the same
 *    call); or the e-way bill later; or look the IRN up after a lost answer. Every call goes with an
 *    idempotency key from the exact data sent, so a retry can't make a second one; the portal's
 *    "2150 Duplicate IRN" is answered by fetching the IRN that exists.
 *  - cancelEInvoice ("Cancel sale invoices"): within 24 hours — the e-way bill first, then the IRN.
 * Results live on the sale (sales/{id}.einvoice), written only here.
 */

const settingsRef = (db: admin.firestore.Firestore) => db.collection("officeSettings").doc(EINVOICE_SETTINGS_DOC);
const secretsRef = (db: admin.firestore.Firestore) => db.collection(EINVOICE_SECRETS).doc("default");
const inEmulator = () => process.env.FUNCTIONS_EMULATOR === "true";
const DAY_MS = 86_400_000;

async function loadProvider(db: admin.firestore.Firestore, gstin: string): Promise<{settings: EInvoiceSettings; provider: EInvoiceProvider}> {
  const s = (await settingsRef(db).get()).data();
  const settings: EInvoiceSettings = {
    enabled: s?.enabled === true || (!s && inEmulator()),
    provider: s?.provider === "apisathi" ? "apisathi" : inEmulator() ? "fake" : "apisathi",
    gspUsername: typeof s?.gspUsername === "string" ? s.gspUsername : "",
    freightHsn: typeof s?.freightHsn === "string" && s.freightHsn ? s.freightHsn : DEFAULT_FREIGHT_HSN,
  };
  if (!settings.enabled) throw new HttpsError("failed-precondition", "E-invoicing isn't switched on. An Admin sets it up in Settings → E-invoice.");
  if (settings.provider === "fake") {
    if (!inEmulator()) throw new HttpsError("failed-precondition", "The test e-invoice service only works on test data.");
    return {settings, provider: new FakeEInvoiceProvider()};
  }
  const secret = (await secretsRef(db).get()).data();
  const apiKey = typeof secret?.apiKey === "string" ? secret.apiKey : "";
  const password = typeof secret?.gspPassword === "string" ? secret.gspPassword : "";
  if (!apiKey || !settings.gspUsername || !password) {
    throw new HttpsError("failed-precondition", "E-invoicing isn't fully set up: the API key, API username or password is missing (Settings → E-invoice).");
  }
  if (!inEmulator() && apiKey.startsWith("test_")) throw new HttpsError("failed-precondition", "A TEST API key is saved. Put in the LIVE key (Settings → E-invoice).");
  return {settings, provider: new ApiSathiProvider(apiKey, {gstin, username: settings.gspUsername, password})};
}

const failText = (f: ProviderFailure) => f.message.replace(/\s*\[\d{3}\]$/, "");
const errorFor = (f: ProviderFailure) =>
  new HttpsError(f.kind === "transient" ? "unavailable" : f.kind === "input" ? "invalid-argument" : "failed-precondition", failText(f));
const keyFor = (kind: string, saleId: string, payload: object) => `${kind}-${saleId}-${crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 20)}`;
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function cleanEwb(raw: unknown): EwbInput {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const d = x.distanceKm === undefined || x.distanceKm === null || x.distanceKm === "" ? 0 : Number(x.distanceKm);
  return {transporterId: s(x.transporterId)?.toUpperCase() ?? null, transporterName: s(x.transporterName), vehicleNo: s(x.vehicleNo)?.replace(/[\s-]/g, "").toUpperCase() ?? null, distanceKm: d, lrNo: s(x.lrNo)?.replace(/\s/g, "").toUpperCase() ?? null, lrDate: s(x.lrDate)};
}

export const saveEInvoiceSettings = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const d = (request.data ?? {}) as Record<string, unknown>;
  const db = admin.firestore();
  const provider = d.provider === "fake" ? "fake" : "apisathi";
  if (provider === "fake" && !inEmulator()) throw new HttpsError("invalid-argument", "The test e-invoice service only works on test data.");
  const gspUsername = typeof d.gspUsername === "string" ? d.gspUsername.trim() : "";
  const freightHsn = typeof d.freightHsn === "string" && d.freightHsn.trim() ? d.freightHsn.trim() : DEFAULT_FREIGHT_HSN;
  if (!/^[0-9]{4,8}$/.test(freightHsn)) throw new HttpsError("invalid-argument", "The freight code must be 4 to 8 digits (e.g. 996511).");
  const apiKey = typeof d.apiKey === "string" ? d.apiKey.trim() : "";
  const gspPassword = typeof d.gspPassword === "string" ? d.gspPassword : "";
  if (apiKey && !/^(test|live)_[A-Za-z0-9_-]{8,}$/.test(apiKey)) throw new HttpsError("invalid-argument", "That doesn't look like an API Sathi key (it starts with test_ or live_).");

  const secrets: Record<string, unknown> = {updatedAt: FieldValue.serverTimestamp()};
  if (apiKey) secrets.apiKey = apiKey;
  if (gspPassword) secrets.gspPassword = gspPassword;
  await secretsRef(db).set(secrets, {merge: true});
  const stored = (await secretsRef(db).get()).data() ?? {};
  const key = typeof stored.apiKey === "string" ? stored.apiKey : "";
  await settingsRef(db).set({
    enabled: d.enabled === true,
    provider,
    gspUsername,
    freightHsn,
    hasApiKey: Boolean(key),
    apiKeyMode: key ? (key.startsWith("live_") ? "live" : "test") : null,
    hasPassword: typeof stored.gspPassword === "string" && stored.gspPassword !== "",
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: {uid: caller.uid, name: caller.name},
  });

  if (d.test !== true || provider === "fake") return {saved: true, connection: provider === "fake" ? "ok" : null};
  // A harmless read: looking up an invoice that doesn't exist tells us whether the key and the API user work.
  const company = (await db.collection("officeSettings").doc("company").get()).data();
  if (!key || !gspUsername || !stored.gspPassword || !company?.gstin) return {saved: true, connection: "incomplete"};
  const p = new ApiSathiProvider(key, {gstin: String(company.gstin), username: gspUsername, password: String(stored.gspPassword)});
  const today = new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Kolkata"}).format(new Date());
  const r = await p.irnByDoc("INV", "CONNECTIONTEST", today);
  if (r.ok || r.kind === "input") return {saved: true, connection: "ok", test: key.startsWith("test_")};
  return {saved: true, connection: r.kind, message: failText(r)};
});

const ADDRESS_KEYS = ["line1", "line2", "city", "district", "pincode", "stateCode"] as const;

/**
 * Fills what's missing in the invoice's copy of the buyer's address from the customer as it is
 * now — a PIN code added in Customers & suppliers after billing, say. Only gaps (or a PIN that
 * isn't 6 digits) are filled; nothing already on the invoice is replaced. The invoice is
 * updated too, so its print matches the e-invoice.
 */
async function fillAddressGaps(db: admin.firestore.Firestore, ref: admin.firestore.DocumentReference, s: SaleForEInvoice): Promise<void> {
  const entityId = (s.customer as {entityId?: unknown}).entityId;
  if (s.customer.isWalkIn || typeof entityId !== "string" || !entityId) return;
  const now = ((await db.collection("entities").doc(entityId).get()).data()?.address ?? null) as Record<string, unknown> | null;
  if (!now || typeof now !== "object") return;
  const cur = {...((s.customer.address ?? {}) as Record<string, unknown>)};
  const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
  let changed = false;
  for (const k of ADDRESS_KEYS) {
    const gap = blank(cur[k]) || (k === "pincode" && !/^[1-9][0-9]{5}$/.test(String(cur[k]).replace(/\s/g, "")));
    if (gap && !blank(now[k]) && (k !== "pincode" || /^[1-9][0-9]{5}$/.test(String(now[k]).replace(/\s/g, "")))) {
      cur[k] = now[k];
      changed = true;
    }
  }
  if (!changed) return;
  s.customer.address = cur as SaleForEInvoice["customer"]["address"];
  await ref.set({customer: {address: cur}}, {merge: true});
}

export const generateEInvoice = onCall({region: "us-central1", timeoutSeconds: 120}, async (request) => {
  const caller = await requireRight(request, "sales");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const saleId = typeof data.saleId === "string" ? data.saleId.trim() : "";
  if (!saleId) throw new HttpsError("invalid-argument", "Which invoice?");
  const action = data.action;
  if (!["check", "irn", "ewb", "refresh"].includes(String(action))) throw new HttpsError("invalid-argument", "Unknown e-invoice action.");
  const db = admin.firestore();
  const ref = db.collection(SALES).doc(saleId);
  const sale = (await ref.get()).data();
  if (!sale || sale.deleted === true) throw new HttpsError("not-found", "That invoice doesn't exist.");
  const s = sale as unknown as SaleForEInvoice & {einvoice?: Record<string, unknown>};
  const ewbIn = data.withEwb === true || action === "ewb" ? cleanEwb(data.ewb) : null;
  const e = (s.einvoice ?? {}) as Record<string, unknown>;

  // An address fixed on the customer after billing (a PIN added) reaches this invoice too.
  if (e.status !== "GENERATED" && e.status !== "CANCELLED") await fillAddressGaps(db, ref, s);

  if (action === "check") {
    const st = (await settingsRef(db).get()).data();
    return {needed: needsEInvoice(s), problems: eInvoiceProblems(s, {freightHsn: typeof st?.freightHsn === "string" ? st.freightHsn : DEFAULT_FREIGHT_HSN}, ewbIn)};
  }

  const {settings, provider} = await loadProvider(db, s.seller.gstin);
  const by = {uid: caller.uid, name: caller.name};
  const now = FieldValue.serverTimestamp();

  if (action === "irn" || action === "refresh") {
    if (e.status === "GENERATED") throw new HttpsError("already-exists", `${s.invoiceNo} already has an e-invoice.`);
    if (e.status === "CANCELLED") throw new HttpsError("failed-precondition", `${s.invoiceNo}'s e-invoice was cancelled. Its number can't get another one. Change the invoice to issue a new number.`);
    if (action === "irn") {
      const problems = eInvoiceProblems(s, settings, ewbIn);
      if (problems.length) throw new HttpsError("failed-precondition", problems.join("\n"), {problems});
    }
    // One at a time per invoice.
    await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data()?.einvoice as Record<string, unknown> | undefined;
      const since = millisOf(cur?.sendingAt);
      if (cur?.status === "SENDING" && since !== null && Date.now() - since < 90_000) throw new HttpsError("aborted", "It's being sent right now. Wait a moment.");
      tx.set(ref, {einvoice: {...(cur ?? {}), status: "SENDING", sendingAt: now}}, {merge: true});
    });
    let answer;
    // Found by looking the number up (not made just now) — must be checked to be this invoice.
    let lookedUp = action === "refresh";
    if (action === "refresh") {
      answer = await provider.irnByDoc("INV", s.invoiceNo, ddmmyyyy(s.invoiceDate));
    } else {
      const payload = irnPayload(s, settings, ewbIn);
      answer = await provider.generateIrn(payload, keyFor("irn", saleId, payload));
      // Already registered (a lost answer earlier — or the number was used elsewhere): fetch the one that exists.
      if (!answer.ok && answer.kind === "input" && portalCode(answer.message) === "2150") {
        answer = await provider.irnByDoc("INV", s.invoiceNo, ddmmyyyy(s.invoiceDate));
        lookedUp = true;
      }
    }
    if (!answer.ok) {
      const unknown = answer.kind === "transient";
      await ref.set({einvoice: {...e, status: unknown ? "UNKNOWN" : "FAILED", error: failText(answer), errorKind: answer.kind, failedAt: now, sendingAt: null}}, {merge: true});
      throw errorFor(answer);
    }
    let r = parseIrnResult(answer.data);
    if (!r && answer.test) {
      // API Sathi's TEST key answers with a placeholder: stand in a clearly-marked test IRN.
      r = {irn: `TEST${crypto.createHash("sha256").update(saleId).digest("hex").slice(4)}`, ackNo: "TEST", ackDate: new Date().toISOString().slice(0, 19).replace("T", " "), signedQr: `TEST-QR ${s.invoiceNo}`, signedInvoice: null, ewbNo: ewbIn ? "TEST" : null, ewbDate: null, ewbValidTill: null};
    }
    if (!r) {
      logger.error("E-invoice answer without an IRN", {saleId, answer: JSON.stringify(answer.data).slice(0, 2000)});
      await ref.set({einvoice: {...e, status: "UNKNOWN", error: "The answer had no IRN in it. Press Check status, or look it up on the e-invoice portal.", errorKind: "unknown", failedAt: now, sendingAt: null}}, {merge: true});
      throw new HttpsError("unknown", "The answer had no IRN in it. Press Check status, or look it up on the e-invoice portal.");
    }
    // Never take another invoice's IRN (same number used by other billing software this year).
    const other = lookedUp && !r.irn.startsWith("TEST") ? notThisInvoice(s, r.signedQr) : null;
    if (other) {
      logger.warn("IRN found under this number belongs to a different invoice", {saleId, invoiceNo: s.invoiceNo});
      await ref.set({einvoice: {...e, status: "FAILED", error: other, errorKind: "duplicate", failedAt: now, sendingAt: null}}, {merge: true});
      throw new HttpsError("failed-precondition", other);
    }
    const ewb = r.ewbNo ? {status: "GENERATED", ewbNo: r.ewbNo, ewbDate: r.ewbDate, validTill: r.ewbValidTill, vehicleNo: ewbIn?.vehicleNo ?? null, transporterId: ewbIn?.transporterId ?? null, lrNo: ewbIn?.lrNo ?? null, lrDate: ewbIn?.lrNo ? ewbIn.lrDate ?? null : null, at: now, by} : null;
    await ref.set({
      einvoice: {
        status: "GENERATED", irn: r.irn, ackNo: r.ackNo, ackDate: r.ackDate, signedQr: r.signedQr,
        signedInvoice: r.signedInvoice && r.signedInvoice.length < 60_000 ? r.signedInvoice : null,
        provider: provider.name, test: answer.test, at: now, by, error: null, errorKind: null, sendingAt: null,
        ...(ewb ? {ewb} : {}),
        // Asked for an e-way bill in the same call but none came back: say so (it can be made next).
        ...(!ewb && ewbIn && action === "irn" ? {ewb: {status: "FAILED", error: "The e-invoice was made, but no e-way bill came back. Make it now with \"Make e-way bill\"."}} : {}),
      },
    }, {merge: true});
    return {irn: r.irn, ackNo: r.ackNo, ewbNo: r.ewbNo, test: answer.test};
  }

  // action === "ewb": an e-way bill for the IRN already made.
  if (e.status !== "GENERATED" || typeof e.irn !== "string") throw new HttpsError("failed-precondition", "Make the e-invoice first.");
  const ew = (e.ewb ?? {}) as Record<string, unknown>;
  if (ew.status === "GENERATED") throw new HttpsError("already-exists", `This invoice already has e-way bill ${ew.ewbNo}.`);
  // Only the e-way bill's own details matter here (the e-invoice is already made).
  const problems = eInvoiceProblems(s, settings, ewbIn).filter((p) => /e-way bill|Vehicle|transporter|Distance/.test(p));
  if (problems.length) throw new HttpsError("failed-precondition", problems.join("\n"), {problems});
  const payload = ewbByIrnPayload(e.irn, ewbIn!);
  const answer = await provider.ewbByIrn(payload, keyFor("ewb", saleId, payload));
  if (!answer.ok) {
    await ref.set({einvoice: {ewb: {...ew, status: "FAILED", error: failText(answer), failedAt: now}}}, {merge: true});
    throw errorFor(answer);
  }
  const w = parseEwbResult(answer.data) ?? (answer.test ? {ewbNo: "TEST", ewbDate: null, ewbValidTill: null} : null);
  if (!w) {
    logger.error("E-way bill answer without a number", {saleId, answer: JSON.stringify(answer.data).slice(0, 2000)});
    throw new HttpsError("unknown", "The answer had no e-way bill number. Look it up on the e-way bill portal.");
  }
  await ref.set({einvoice: {ewb: {status: "GENERATED", ewbNo: w.ewbNo, ewbDate: w.ewbDate, validTill: w.ewbValidTill, vehicleNo: ewbIn!.vehicleNo, transporterId: ewbIn!.transporterId, lrNo: ewbIn!.lrNo ?? null, lrDate: ewbIn!.lrNo ? ewbIn!.lrDate ?? null : null, at: now, by, error: null}}}, {merge: true});
  return {ewbNo: w.ewbNo, validTill: w.ewbValidTill, test: answer.test};
});

export const cancelEInvoice = onCall({region: "us-central1", timeoutSeconds: 120}, async (request) => {
  const caller = await requireRight(request, "salesChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const saleId = typeof data.saleId === "string" ? data.saleId.trim() : "";
  const reason = String(data.reason ?? "") as CancelReason;
  if (!saleId) throw new HttpsError("invalid-argument", "Which invoice?");
  if (!(reason in CANCEL_REASON_TEXT)) throw new HttpsError("invalid-argument", "Choose why it's being cancelled.");
  const remark = typeof data.remark === "string" ? data.remark : "";
  const onlyEwb = data.only === "ewb";
  const db = admin.firestore();
  const ref = db.collection(SALES).doc(saleId);
  const sale = (await ref.get()).data();
  if (!sale || sale.deleted === true) throw new HttpsError("not-found", "That invoice doesn't exist.");
  const e = (sale.einvoice ?? {}) as Record<string, unknown>;
  const ew = (e.ewb ?? {}) as Record<string, unknown>;
  if (e.status !== "GENERATED") throw new HttpsError("failed-precondition", "There's no e-invoice to cancel on this invoice.");
  const made = millisOf(onlyEwb ? ew.at : e.at);
  if (made !== null && Date.now() - made > DAY_MS) {
    throw new HttpsError("failed-precondition", onlyEwb ?
      "An e-way bill can only be cancelled within 24 hours of making it." :
      "An e-invoice can only be cancelled within 24 hours. After that the fix is a credit note (not in the app yet). Ask your CA.");
  }
  const {provider} = await loadProvider(db, String(sale.seller?.gstin ?? ""));
  const by = {uid: caller.uid, name: caller.name};
  const now = FieldValue.serverTimestamp();

  // The e-way bill goes first (the portal won't cancel an IRN with a live e-way bill).
  if (ew.status === "GENERATED" && typeof ew.ewbNo === "string" && ew.ewbNo !== "TEST") {
    const payload = cancelEwbPayload(ew.ewbNo, reason, remark);
    const a = await provider.cancelEwb(payload, keyFor("cewb", saleId, payload));
    if (!a.ok) throw errorFor(a);
  }
  if (ew.status === "GENERATED") await ref.set({einvoice: {ewb: {...ew, status: "CANCELLED", cancelledAt: now, cancelledBy: by}}}, {merge: true});
  if (onlyEwb) return {cancelled: "ewb"};

  const payload = cancelIrnPayload(String(e.irn), reason, remark);
  const a = await provider.cancelIrn(payload, keyFor("cirn", saleId, payload));
  if (!a.ok) throw errorFor(a);
  await ref.set({einvoice: {status: "CANCELLED", cancel: {reason: CANCEL_REASON_TEXT[reason], remark, by, at: now}}}, {merge: true});
  return {cancelled: "irn"};
});
