import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {requestId as parseRequestId} from "../stock/stockModel";
import {onceInTx, text} from "../money/common";
import {bad} from "../money/moneyModel";
import {MAX_MANUAL_PACK_PRICE_PAISE} from "../sales/saleModel";

/**
 * Services on invoices (Sharnya, 3 Jan 2027): labour, testing, repair… A saved list
 * (services/{id}), picked on a sale like a product; the price can be changed on the invoice.
 * Never in stock. On a sale a service's sku is "svc:<id>" (see loadProducts).
 * Anyone who makes sale invoices or changes products may add, change or archive one.
 */
export const SERVICES = "services";
export const SERVICE_SKU_PREFIX = "svc:";
export const SERVICE_GST_RATES = [0, 5, 12, 18, 28, 40];

export interface ServiceInput {
  name: string;
  sacCode: string;
  gstPct: number;
  pricePaise: number | null;
  unit: string;
}

/** Checks one service; throws invalid-argument with a plain message. Pure. */
export function serviceInput(d: Record<string, unknown>): ServiceInput {
  const name = text(d.name, "Name", 100);
  if (name.length < 2) bad("Give the service a name.");
  const sacCode = typeof d.sacCode === "string" ? d.sacCode.replace(/\s+/g, "") : "";
  if (!/^99\d{4}$/.test(sacCode)) bad("The SAC code is 6 digits starting with 99, e.g. 998729.");
  const gstPct = Number(d.gstPct);
  if (!SERVICE_GST_RATES.includes(gstPct)) bad(`GST rate must be one of ${SERVICE_GST_RATES.join(", ")}%.`);
  let pricePaise: number | null = null;
  if (d.pricePaise !== undefined && d.pricePaise !== null) {
    pricePaise = Number(d.pricePaise);
    if (!Number.isInteger(pricePaise) || pricePaise < 1 || pricePaise > MAX_MANUAL_PACK_PRICE_PAISE) bad("The price must be from ₹0.01 to ₹10,00,000, or left empty.");
  }
  const unit = typeof d.unit === "string" && d.unit.trim() ? text(d.unit, "Unit", 20) : "Job";
  return {name, sacCode, gstPct, pricePaise, unit};
}

export const saveService = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "sales", "products");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const serviceId = typeof data.serviceId === "string" && data.serviceId.trim() ? data.serviceId.trim() : null;
  const input = serviceInput(data);
  const db = admin.firestore();
  const by = {uid: caller.uid, name: caller.name};

  return onceInTx(db, reqId, "saveService", async (tx) => {
    const same = await tx.get(db.collection(SERVICES).where("nameLower", "==", input.name.toLowerCase()));
    if (same.docs.some((d) => d.id !== serviceId && d.data().deleted !== true)) bad(`There's already a service called ${input.name}.`);
    const now = FieldValue.serverTimestamp();
    const fields = {...input, nameLower: input.name.toLowerCase()};
    if (!serviceId) {
      const ref = db.collection(SERVICES).doc();
      tx.create(ref, {...fields, active: true, deleted: false, createdBy: by, updatedBy: by, createdAt: now, updatedAt: now});
      return {serviceId: ref.id};
    }
    const ref = db.collection(SERVICES).doc(serviceId);
    const d = (await tx.get(ref)).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", "That service doesn't exist.");
    tx.update(ref, {...fields, ...(typeof data.active === "boolean" ? {active: data.active} : {}), updatedBy: by, updatedAt: now});
    return {serviceId};
  });
});
