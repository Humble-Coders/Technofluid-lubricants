import { collection, doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { BillMatch, ReadBill } from "@technofluid/core";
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
/** Where the client creates (or deletes) their Anthropic API key. */
export const ANTHROPIC_KEYS_URL = "https://console.anthropic.com/settings/keys";
/** Roughly what one bill costs before there's any history (Claude Sonnet 5.5), in micro-dollars. */
export const DEFAULT_BILL_COST_MICRO_USD = 15_000;
/** Only for showing an approximate rupee figure next to the dollars Anthropic charges. */
export const APPROX_INR_PER_USD = 88;

export interface AiWallet {
  balanceMicroUsd: number;
  spentMicroUsd: number;
  reads: number;
  /** Average real cost of a bill so far (or the default estimate before the first one). */
  perBillMicroUsd: number;
  /** The client's Anthropic key is set (only its last 4 characters ever reach the app). */
  keySet: boolean;
  keyLast4: string | null;
  keySetBy: string | null;
}

export function watchAiWallet(onChange: (w: AiWallet) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "aiWallet", "main"),
    (snap) => {
      const d = snap.data() ?? {};
      const reads = Number(d.reads ?? 0);
      const spent = Number(d.spentMicroUsd ?? 0);
      onChange({
        balanceMicroUsd: Number(d.balanceMicroUsd ?? 0),
        spentMicroUsd: spent,
        reads,
        perBillMicroUsd: reads > 0 ? Math.max(1, Math.round(spent / reads)) : DEFAULT_BILL_COST_MICRO_USD,
        keySet: d.keySet === true,
        keyLast4: typeof d.keyLast4 === "string" ? d.keyLast4 : null,
        keySetBy: typeof d.keySetBy?.name === "string" ? d.keySetBy.name : null,
      });
    },
    onError,
  );
}

/**
 * "Fill from a bill" (AI) is hidden for this update (1 Dec 2026) — its functions and rules aren't
 * deployed yet. Set to true to bring it back; nothing else needs changing.
 */
export const AI_BILL_READING_ENABLED = false;

/** Items picked before for suppliers' printed descriptions (saved with each purchase). */
export function watchBillMatches(onChange: (m: BillMatch[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "billItemMatches"),
    (snap) =>
      onChange(
        snap.docs.map((d) => {
          const x = d.data();
          return { supplierEntityId: String(x.supplierEntityId ?? ""), key: String(x.key ?? ""), itemId: String(x.itemId ?? "") };
        }),
      ),
    () => onChange([]),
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

export async function readBillFile(file: File): Promise<{ reading: ReadBill; costMicroUsd: number; balanceMicroUsd: number; retried: boolean; check: string | null }> {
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

/** Admin: set the client's Anthropic key (checked with Anthropic first), or remove it (null). */
export async function setAiKey(apiKey: string | null): Promise<{ keySet: boolean; keyLast4?: string }> {
  try {
    return (await httpsCallable(functions, "setAiKey")({ apiKey })).data as never;
  } catch (e) {
    throw new Error(await friendlyError(e));
  }
}
