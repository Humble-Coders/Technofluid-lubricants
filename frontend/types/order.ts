// File: frontend/types/order.ts
import type { Timestamp } from "firebase/firestore";

export type OrderStatus =
  | "pending"
  | "processing"
  | "approved"
  | "rejected"
  | "cancelled"
  | "delivered"
  | string;

export type FirestoreDateValue = Timestamp | Date | string | null;

/** One priced line, as the server returns it (paise, before GST). */
export type OrderLine = {
  sku: string;
  productName: string;
  packLabel: string;
  packs: number;
  pricePer: string;
  /** The list price on its own basis (per litre, per kg …), as set in the office app. */
  listPricePaise?: number;
  packQtyMilli?: number;
  baseUnit?: string;
  packPricePaise: number;
  lineTotalPaise: number;
  /** How soon it was needed when ordered (the current value is in Order.urgencyBySku). */
  urgency?: string;
};

/** What an order comes to, worked out on the server. */
export type OrderQuote = {
  lines: OrderLine[];
  subtotalPaise: number;
  totalPaise: number;
  /** Lines the server couldn't price (no price set yet …), with the reason. Preview only. */
  unpriced?: { sku: string; reason: string }[];
};

export type Order = {
  id: string;
  salespersonId: string;
  distributorId?: string;
  distributorName: string;
  itemsSummary: string;
  totalQty: number;
  totalAmount: number;
  /** Older orders only: a coupon discount in rupees (coupons were dropped, 29 Dec 2026). */
  discount?: number;
  status: OrderStatus;
  createdAt?: FirestoreDateValue;
  /** The invoice made for each dispatch so far (office app, 29 Dec 2026). */
  dispatchInvoices?: { dispatchNo: number; invoiceNo: string }[];
  /** Each dispatch: what went, its invoice, and whether it was received (30 Dec 2026). */
  dispatches?: OrderDispatchInfo[];
  /** Orders placed through placeOrder (26 Dec 2026) carry their lines and paise totals. */
  lines?: OrderLine[];
  totalPaise?: number;
  /** How soon each product is needed now (by SKU); can change until dispatch. */
  urgencyBySku?: Record<string, string>;
  /** Who pressed "Place order": only they can change or delete it, until it's accepted. */
  placedBy?: { uid: string; name: string; role: string } | null;
  /** What happened to the order, oldest first: status changes and the placer's changes. */
  history?: { at: Date | null; by: string; text: string; note?: string }[];
};

/** One dispatch of an order as the website shows it (30 Dec 2026). */
export type OrderDispatchInfo = {
  /** The dispatch record's id (newer dispatches), used to mark it received. */
  id: string;
  no: number;
  /** Newer dispatches are numbered across all orders (#12); older ones have none. */
  shipmentNo: number | null;
  packs: number;
  invoiceNo: string | null;
  received: { onBehalf: boolean } | null;
};
