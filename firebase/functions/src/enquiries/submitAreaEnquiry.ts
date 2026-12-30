import * as admin from "firebase-admin";
import {createHash} from "node:crypto";
import {FieldValue} from "firebase-admin/firestore";
import {logger} from "firebase-functions";
import {HttpsError} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";

/**
 * The website's enquiry form ("Share area", Sharnya, 30 Dec 2026). Anyone may call it (they are
 * signed out). Input {name, phone, message, pincode?, website?}.
 *
 *  - With a PIN code that an active distributor covers (servicePincodes), the enquiry goes to
 *    that distributor (all of them when PIN lists overlap) and they get a notification. Else it
 *    goes to the office. The office sees every enquiry either way.
 *  - The answer never names the distributor: their details stay private.
 *  - Limits against spam: 3 a day per mobile number, 200 a day in all. Over a limit nothing is
 *    saved and the visitor is asked to call or WhatsApp. `website` is a hidden field people
 *    never fill: when a bot fills it, the answer is {ok: true} and nothing is saved.
 */

export const ENQUIRIES = "enquiries";
const LIMITS = "enquiry_limits";
const PER_PHONE_PER_DAY = 3;
const ALL_PER_DAY = 200;

const today = () => new Date().toISOString().slice(0, 10);
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 40);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

async function withinLimits(phone: string): Promise<boolean> {
  const db = admin.firestore();
  const day = today();
  const mine = db.doc(`${LIMITS}/${hash(phone)}`);
  const all = db.doc(`${LIMITS}/_all`);
  return db.runTransaction(async (tx) => {
    const [m, a] = await Promise.all([tx.get(mine), tx.get(all)]);
    const mCount = m.get("day") === day ? Number(m.get("count") ?? 0) : 0;
    const aCount = a.get("day") === day ? Number(a.get("count") ?? 0) : 0;
    if (mCount >= PER_PHONE_PER_DAY || aCount >= ALL_PER_DAY) return false;
    tx.set(mine, {day, count: mCount + 1, lastAt: new Date()});
    tx.set(all, {day, count: aCount + 1, lastAt: new Date()});
    return true;
  });
}

export const submitAreaEnquiry = onCall({region: "us-central1"}, async (request) => {
  const data = (request.data ?? {}) as Record<string, unknown>;
  if (text(data.website, 200)) return {ok: true}; // a bot filled the hidden field

  const name = text(data.name, 100);
  const digits = (typeof data.phone === "string" ? data.phone : "").replace(/\D/g, "");
  const phone = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const message = typeof data.message === "string" ? data.message.trim().slice(0, 2000) : "";
  const pincode = (typeof data.pincode === "string" ? data.pincode : "").replace(/\D/g, "");

  if (name.length < 2) throw new HttpsError("invalid-argument", "Please enter your name.", {code: "BAD_NAME"});
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpsError("invalid-argument", "Enter a 10-digit mobile number.", {code: "BAD_PHONE"});
  if (message.length < 5) throw new HttpsError("invalid-argument", "Please write a short message.", {code: "BAD_MESSAGE"});
  if (pincode && !/^[1-9]\d{5}$/.test(pincode)) throw new HttpsError("invalid-argument", "Enter a 6-digit PIN code, or leave it empty.", {code: "BAD_PIN"});

  if (!(await withinLimits(phone))) {
    logger.warn("submitAreaEnquiry: limit reached", {kind: "activity"});
    throw new HttpsError("resource-exhausted", "You've sent a few messages today. Please call or WhatsApp us instead.", {code: "LIMIT"});
  }

  const db = admin.firestore();
  const covering = pincode
    ? (await db.collection("distributors").where("servicePincodes", "array-contains", pincode).get()).docs.filter((d) => {
        const x = d.data();
        return x.deleted !== true && x.status === "approved" && x.isActive === true;
      })
    : [];

  const ref = db.collection(ENQUIRIES).doc();
  const batch = db.batch();
  batch.create(ref, {
    name,
    phone,
    message,
    pincode: pincode || null,
    distributorIds: covering.map((d) => d.id),
    distributors: covering.map((d) => ({id: d.id, name: String(d.get("name") ?? "")})),
    status: "new",
    handledBy: null,
    handledAt: null,
    source: "website",
    deleted: false,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  for (const d of covering) {
    batch.create(db.collection("notifications").doc(), {
      userId: d.id,
      title: "New enquiry from your area",
      body: `${name}, PIN ${pincode}`,
      link: "/distributor/enquiries",
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return {ok: true, toDistributor: covering.length > 0};
});
