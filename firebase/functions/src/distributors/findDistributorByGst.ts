import * as admin from "firebase-admin";
import {HttpsError} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";
import {requireWorker, withinDailyCap} from "../auth/requireWorker";

/**
 * "Link to me" lookup (Sharnya, 30 Dec 2026, M2): salespeople can no longer read every
 * distributor, so finding one by GST number comes here. Returns only the one distributor
 * with that GSTIN (or none), and who has it: this salesperson, another, or nobody.
 * Office staff and salespeople only; 300 lookups a day per login.
 */
const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;

export const findDistributorByGst = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireWorker(request);
  const gst = typeof request.data?.gstNumber === "string" ? request.data.gstNumber.trim().toUpperCase() : "";
  if (!GSTIN_RE.test(gst)) throw new HttpsError("invalid-argument", "Enter a 15-character GST number.");
  if (!(await withinDailyCap("distributor_lookup_limits", caller.uid, 300))) {
    throw new HttpsError("resource-exhausted", "Too many lookups today. Try again tomorrow.");
  }
  const db = admin.firestore();
  const snap = await db.collection("distributors").where("gstNumber", "==", gst).limit(5).get();
  const doc = snap.docs.find((d) => d.data().deleted !== true);
  if (!doc) return {found: false};
  const d = doc.data();
  const owner = typeof d.createdBy === "string" ? d.createdBy : "";
  let owner_is_salesperson = false;
  if (owner && owner !== caller.uid) owner_is_salesperson = (await db.collection("users").doc(owner).get()).data()?.role === "salesperson";
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    found: true,
    owner: owner === caller.uid ? "you" : owner_is_salesperson ? "other_salesperson" : "nobody",
    distributor: {
      id: doc.id,
      name: str(d.name),
      phone: str(d.phone),
      email: str(d.email),
      address: str(d.address),
      pincode: str(d.pincode),
      gstNumber: gst,
      status: str(d.status),
      distributorType: str(d.distributorType),
      territory: d.territory && typeof d.territory === "object" ? d.territory : null,
      assignedProducts: Array.isArray(d.assignedProducts) ? d.assignedProducts : [],
    },
  };
});
