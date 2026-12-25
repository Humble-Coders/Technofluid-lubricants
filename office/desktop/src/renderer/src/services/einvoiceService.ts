import { doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FirebaseError } from "firebase/app";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * GST e-invoice + e-way bill (22 Dec 2026). Everything goes through the Cloud Functions
 * (generateEInvoice, cancelEInvoice, saveEInvoiceSettings); the results are on the sale
 * (sales/{id}.einvoice). The provider's API key and the GSP password are never readable here.
 */

export interface EInvoiceSettingsView {
  enabled: boolean;
  provider: "apisathi" | "fake";
  gspUsername: string;
  freightHsn: string;
  hasApiKey: boolean;
  apiKeyMode: "test" | "live" | null;
  hasPassword: boolean;
}

export function watchEInvoiceSettings(onChange: (s: EInvoiceSettingsView | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "officeSettings", "einvoice"),
    (snap) => {
      const d = snap.data();
      if (!d) return onChange(null);
      onChange({
        enabled: d.enabled === true,
        provider: d.provider === "fake" ? "fake" : "apisathi",
        gspUsername: typeof d.gspUsername === "string" ? d.gspUsername : "",
        freightHsn: typeof d.freightHsn === "string" ? d.freightHsn : "996511",
        hasApiKey: d.hasApiKey === true,
        apiKeyMode: d.apiKeyMode === "live" || d.apiKeyMode === "test" ? d.apiKeyMode : null,
        hasPassword: d.hasPassword === true,
      });
    },
    () => onChange(null),
  );
}

async function call<T>(name: string, data: unknown): Promise<T> {
  try {
    return (await httpsCallable(functions, name, { timeout: 130_000 })(data)).data as T;
  } catch (e) {
    // The checks come back as one message per line.
    if (e instanceof FirebaseError && ["functions/failed-precondition", "functions/invalid-argument", "functions/already-exists", "functions/aborted", "functions/unavailable", "functions/unknown"].includes(e.code)) {
      throw new Error(e.message.replace(/\s*\[\d{3}\]$/, ""));
    }
    throw new Error(await friendlyError(e));
  }
}

export interface SaveEInvoiceSettings {
  enabled: boolean;
  provider: "apisathi" | "fake";
  gspUsername: string;
  /** Empty = keep the saved one. */
  gspPassword: string;
  /** Empty = keep the saved one. */
  apiKey: string;
  freightHsn: string;
  test: boolean;
}

export function saveEInvoiceSettings(s: SaveEInvoiceSettings) {
  return call<{ saved: boolean; connection: "ok" | "auth" | "balance" | "transient" | "input" | "incomplete" | null; message?: string; test?: boolean }>("saveEInvoiceSettings", s);
}

export interface EwbDetails {
  transporterId: string;
  transporterName: string;
  vehicleNo: string;
  distanceKm: string;
  /** Transporter's LR / GR number and date (YYYY-MM-DD); optional. */
  lrNo: string;
  lrDate: string;
}

const ewbBody = (e: EwbDetails) => ({ transporterId: e.transporterId, transporterName: e.transporterName, vehicleNo: e.vehicleNo, distanceKm: e.distanceKm.trim() === "" ? 0 : Number(e.distanceKm), lrNo: e.lrNo, lrDate: e.lrNo.trim() ? e.lrDate : "" });

export const checkEInvoice = (saleId: string, ewb: EwbDetails | null) =>
  call<{ needed: boolean; problems: string[] }>("generateEInvoice", { saleId, action: "check", withEwb: Boolean(ewb), ...(ewb ? { ewb: ewbBody(ewb) } : {}) });
export const makeEInvoice = (saleId: string, ewb: EwbDetails | null) =>
  call<{ irn: string; ackNo: string; ewbNo: string | null; test: boolean }>("generateEInvoice", { saleId, action: "irn", withEwb: Boolean(ewb), ...(ewb ? { ewb: ewbBody(ewb) } : {}) });
export const makeEwayBill = (saleId: string, ewb: EwbDetails) => call<{ ewbNo: string; validTill: string | null }>("generateEInvoice", { saleId, action: "ewb", ewb: ewbBody(ewb) });
export const refreshEInvoice = (saleId: string) => call<{ irn: string }>("generateEInvoice", { saleId, action: "refresh" });

export type CancelReason = "1" | "2" | "3" | "4";
export const CANCEL_REASONS: [CancelReason, string][] = [["2", "Data entry mistake"], ["3", "Order cancelled"], ["1", "Duplicate"], ["4", "Other"]];
export const cancelEInvoice = (saleId: string, reason: CancelReason, remark: string, onlyEwb = false) =>
  call<{ cancelled: "ewb" | "irn" }>("cancelEInvoice", { saleId, reason, remark, ...(onlyEwb ? { only: "ewb" } : {}) });
