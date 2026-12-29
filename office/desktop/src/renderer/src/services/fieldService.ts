import { collection, getDocs, onSnapshot, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * Salespeople's field visits and the firms they found (Sharnya, 29 Dec 2026: the website's Admin
 * side moves into the office app). Logged on the website by salespeople; the office only looks
 * (Admin, as the website's Admin did). Photos and videos sit in visits/{id}/media.
 */

export interface PriorityItem {
  productName: string;
  quantity: number;
}

export interface Priorities {
  monthly: PriorityItem[];
  annually: PriorityItem[];
}

export interface RelatedFirm {
  name: string;
  gstNumber: string | null;
  address: string | null;
  priorities: Priorities;
}

export interface FieldVisit {
  id: string;
  salespersonId: string;
  salespersonName: string;
  firmName: string;
  gstNumber: string | null;
  address: string | null;
  status: "draft" | "submitted";
  location: { lat: number; lng: number } | null;
  priorities: Priorities;
  relatedFirms: RelatedFirm[];
  createdAt: Date | null;
}

export interface VisitMedia {
  url: string;
  type: "image" | "video";
}

export interface FieldFirm {
  id: string;
  name: string;
  gstNumber: string | null;
  address: string | null;
  location: { lat: number; lng: number } | null;
  priorities: Priorities;
  /** From the GST check, when it was done. */
  gst: { legalName: string | null; tradeName: string | null; status: string | null; registeredOn: string | null; constitution: string | null; registeredAddress: string | null; state: string | null; pincode: string | null } | null;
  updatedAt: Date | null;
}

export interface FirmHistoryEntry {
  name: string;
  address: string | null;
  priorities: Priorities;
  at: Date | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const str = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);
const date = (x: unknown): Date | null => {
  if (x && typeof (x as { toDate?: () => Date }).toDate === "function") return (x as { toDate: () => Date }).toDate();
  if (typeof x === "string" || x instanceof Date) {
    const d = new Date(x);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
};
const items = (x: unknown): PriorityItem[] =>
  Array.isArray(x)
    ? x.filter(isObj).map((i) => ({ productName: String(i.productName ?? i.productId ?? ""), quantity: typeof i.quantity === "number" ? i.quantity : Number(i.quantity ?? 0) || 0 })).filter((i) => i.productName)
    : [];
const priorities = (x: unknown): Priorities => (isObj(x) ? { monthly: items(x.monthly), annually: items(x.annually) } : { monthly: [], annually: [] });
const location = (x: unknown): { lat: number; lng: number } | null =>
  isObj(x) && typeof x.lat === "number" && typeof x.lng === "number" && (x.lat !== 0 || x.lng !== 0) ? { lat: x.lat, lng: x.lng } : null;

function toVisit(id: string, d: DocumentData): FieldVisit {
  return {
    id,
    salespersonId: String(d.salespersonId ?? ""),
    salespersonName: String(d.salespersonName ?? "") || "Unknown salesperson",
    firmName: String(d.firmName ?? "").trim(),
    gstNumber: str(d.gstNumber),
    address: str(d.address),
    status: d.status === "submitted" ? "submitted" : "draft",
    location: location(d.location),
    priorities: priorities(d.priorities),
    relatedFirms: Array.isArray(d.relatedFirms)
      ? d.relatedFirms.filter(isObj).map((f) => ({ name: String(f.name ?? f.gstNumber ?? "").trim(), gstNumber: str(f.gstNumber), address: str(f.address), priorities: priorities(f.priorities) })).filter((f) => f.name)
      : [],
    createdAt: date(d.createdAt),
  };
}

/** Field visits, newest first (older "legacy" visits and ones without a firm are left out, as on the website). */
export function watchVisits(onChange: (rows: FieldVisit[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "visits"),
    (snap) =>
      onChange(
        snap.docs
          .map((x) => ({ id: x.id, d: x.data({ serverTimestamps: "estimate" }) }))
          .filter(({ d }) => d.visitType !== "legacy" && d.deleted !== true)
          .map(({ id, d }) => toVisit(id, d))
          .filter((v) => v.firmName)
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
      ),
    onError,
  );
}

export async function getVisitMedia(visitId: string): Promise<VisitMedia[]> {
  const snap = await getDocs(collection(db, "visits", visitId, "media"));
  return snap.docs.map((x) => x.data()).filter((m) => typeof m.url === "string" && m.url).map((m) => ({ url: String(m.url), type: m.type === "video" ? "video" : "image" }));
}

function toFirm(id: string, d: DocumentData): FieldFirm {
  const gstChecked = d.gstVerifiedAt || d.legalName || d.gstStatus;
  return {
    id,
    name: String(d.currentName ?? d.tradeName ?? d.legalName ?? "").trim() || id,
    gstNumber: str(d.gstNumber),
    address: str(d.currentAddress) ?? str(d.registeredAddress),
    location: location(d.currentLocation),
    priorities: priorities(d.defaultPriorities),
    gst: gstChecked
      ? { legalName: str(d.legalName), tradeName: str(d.tradeName), status: str(d.gstStatus), registeredOn: str(d.registrationDate), constitution: str(d.constitution), registeredAddress: str(d.registeredAddress), state: str(d.state), pincode: str(d.pincode) }
      : null,
    updatedAt: date(d.updatedAt),
  };
}

export function watchFirms(onChange: (rows: FieldFirm[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "firms"),
    (snap) => onChange(snap.docs.filter((x) => x.data().deleted !== true).map((x) => toFirm(x.id, x.data({ serverTimestamps: "estimate" }))).sort((a, b) => a.name.localeCompare(b.name))),
    onError,
  );
}

export async function getFirmHistory(firmId: string): Promise<FirmHistoryEntry[]> {
  const snap = await getDocs(collection(db, "firms", firmId, "history"));
  return snap.docs
    .map((x) => x.data())
    .map((h) => ({ name: String(h.firmName ?? ""), address: str(h.address), priorities: priorities(h.priorities), at: date(h.updatedAt) }))
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
}

/** Opens in the browser (the app sends https links there). */
export const mapsUrl = (l: { lat: number; lng: number }) => `https://www.google.com/maps?q=${l.lat},${l.lng}`;
