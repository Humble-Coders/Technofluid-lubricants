import { doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { ReadBill } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";
import { newRequestId } from "./stockService";

/**
 * Reading supplier bills with AI (New purchase). The client pays Anthropic directly; the app
 * keeps a wallet of what's left (Anthropic has no API for the balance) — see the
 * readPurchaseDocument / recordAiRecharge Cloud Functions.
 */

/** Where the client tops up their Anthropic credit (opens in the browser). */
export const ANTHROPIC_BILLING_URL = "https://console.anthropic.com/settings/billing";
/** Roughly what one bill costs before there's any history (Claude Haiku), in micro-dollars. */
export const DEFAULT_BILL_COST_MICRO_USD = 1_500;
/** Only for showing an approximate rupee figure next to the dollars Anthropic charges. */
export const APPROX_INR_PER_USD = 88;

export interface AiWallet {
  balanceMicroUsd: number;
  spentMicroUsd: number;
  reads: number;
  /** Average real cost of a bill so far (or the default estimate before the first one). */
  perBillMicroUsd: number;
}

export function watchAiWallet(onChange: (w: AiWallet) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "aiWallet", "main"),
    (snap) => {
      const d = snap.data() ?? {};
      const reads = Number(d.reads ?? 0);
      const spent = Number(d.spentMicroUsd ?? 0);
      onChange({ balanceMicroUsd: Number(d.balanceMicroUsd ?? 0), spentMicroUsd: spent, reads, perBillMicroUsd: reads > 0 ? Math.max(1, Math.round(spent / reads)) : DEFAULT_BILL_COST_MICRO_USD });
    },
    onError,
  );
}

export const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
export const approxInr = (micro: number) => `about ₹${Math.round((micro / 1_000_000) * APPROX_INR_PER_USD).toLocaleString("en-IN")}`;

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
export const ACCEPT_ATTR = ".jpg,.jpeg,.png,.webp,.gif,.pdf";

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(new Error("That file couldn't be opened."));
    r.readAsDataURL(file);
  });
}

export async function readBillFile(file: File): Promise<{ reading: ReadBill; costMicroUsd: number; balanceMicroUsd: number; retried: boolean }> {
  if (!ACCEPTED.includes(file.type)) throw new Error("Use a photo (JPG, PNG, WEBP) or a PDF of the bill.");
  if (file.size > 8 * 1024 * 1024) throw new Error("That file is too big (over 8 MB). A clear photo or the supplier's PDF is enough.");
  const data = await toBase64(file);
  try {
    return (await httpsCallable(functions, "readPurchaseDocument", { timeout: 200_000 })({ requestId: newRequestId(), mediaType: file.type, data, fileName: file.name })).data as never;
  } catch (e) {
    throw new Error(await friendlyError(e));
  }
}

export async function recordAiRecharge(amountUsd: number, note: string): Promise<{ balanceMicroUsd: number }> {
  try {
    return (await httpsCallable(functions, "recordAiRecharge")({ requestId: newRequestId(), amountUsd, note })).data as never;
  } catch (e) {
    throw new Error(await friendlyError(e));
  }
}
