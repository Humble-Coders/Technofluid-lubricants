// File: frontend/lib/api/orders.ts
import { FunctionsError, httpsCallable } from "firebase/functions";

import { functions } from "@/lib/firebase";
import type { Urgency } from "@/lib/urgency";
import type { OrderQuote } from "@/types/order";

/** One product line as the browser sends it: the server decides every price. */
export type OrderLineInput = { sku: string; packs: number; urgency?: Urgency };

export type PlaceOrderPayload = {
  lines: OrderLineInput[];
  /** Salesperson only: the distributor the order is for (a distributor orders for themselves). */
  distributorId?: string;
  /** Distributor only: the dealer lists this order is made from (placing it is the permission). */
  fromDealerOrders?: string[];
};

type PreviewResponse = OrderQuote & { preview: true };
type PlaceResponse = { orderId: string; totalPaise: number; alreadyDone: boolean };

/** The server's own words (they're written for people), or a plain fallback. */
function orderError(error: unknown): Error {
  if (error instanceof FunctionsError) {
    if (error.code === "functions/unauthenticated") return new Error("Please sign in again.");
    if (error.code === "functions/internal" || error.code === "functions/unavailable") return new Error("Couldn't reach the server. Please try again.");
    return new Error(error.message.replace(/\s*\[\d{3}\]$/, ""));
  }
  return error instanceof Error ? error : new Error("Something went wrong. Please try again.");
}

/** Prices the lines on the server; nothing is saved. */
export async function previewOrder(payload: PlaceOrderPayload): Promise<OrderQuote> {
  try {
    const callable = httpsCallable<PlaceOrderPayload & { preview: true }, PreviewResponse>(functions, "placeOrder");
    const { data } = await callable({ ...payload, preview: true });
    return data;
  } catch (error) {
    throw orderError(error);
  }
}

/**
 * Places the order: priced on the server, saved as pending. `requestId` makes a retry
 * (double click, flaky network) return the same order instead of a second one.
 */
export async function placeOrder(payload: PlaceOrderPayload, requestId: string): Promise<PlaceResponse> {
  try {
    const callable = httpsCallable<PlaceOrderPayload & { requestId: string }, PlaceResponse>(functions, "placeOrder");
    const { data } = await callable({ ...payload, requestId });
    return data;
  } catch (error) {
    throw orderError(error);
  }
}

/**
 * The person who placed an order changes its lines (priced again on the server) or deletes
 * it, while it waits to be accepted (29 Dec 2026).
 */
export async function changeOrder(orderId: string, change: { action: "edit"; lines: OrderLineInput[] } | { action: "delete" }): Promise<{ totalPaise: number }> {
  try {
    const callable = httpsCallable<Record<string, unknown>, { totalPaise: number }>(functions, "changeOrder");
    const { data } = await callable({ orderId, ...change });
    return data;
  } catch (error) {
    throw orderError(error);
  }
}

/** A fresh id for one attempt to place an order. */
export const newOrderRequestId = () => `ord_${crypto.randomUUID().replace(/-/g, "")}`;

/** The distributor marks a dispatch received (30 Dec 2026): their points are added. */
export async function markReceived(shipmentId: string): Promise<{ points: number; alreadyDone: boolean }> {
  try {
    const { data } = await httpsCallable<{ action: "received"; shipmentId: string }, { points: number; alreadyDone: boolean }>(functions, "orderDeliveryStep")({ action: "received", shipmentId });
    return data;
  } catch (error) {
    throw orderError(error);
  }
}

/** The distributor marks a dealer's goods sent on (30 Dec 2026): the dealer is told. */
export async function markSentToDealer(dealerListId: string): Promise<void> {
  try {
    await httpsCallable<{ action: "sent_to_dealer"; dealerListId: string }, unknown>(functions, "orderDeliveryStep")({ action: "sent_to_dealer", dealerListId });
  } catch (error) {
    throw orderError(error);
  }
}
