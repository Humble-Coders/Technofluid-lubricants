import * as admin from "firebase-admin";
import {logger} from "firebase-functions/v2";
import {HttpsError, type CallableRequest} from "firebase-functions/v2/https";

/**
 * Roles and rights in Technofluid Office (Sharnya, 22 Dec 2026) — the server's copy of
 * office/core/src/rights.ts (its rights.test.ts checks this file agrees). An account has one
 * role (users/{uid}.role: "admin", "accounts", "supervisor" or an officeRoles/{id} an Admin
 * made) plus its own extraRights. Admin = every right, no limits. Admin-only work stays on
 * requireRole(["admin"]).
 */

export const RIGHTS = [
  "sales", "salesChange", "invoiceNumbers", "invoicePrices", "customers", "purchases", "purchasesChange", "money", "reports",
  "stockView", "prices", "stock", "production", "recipes", "products", "costs", "approvals",
  "orders", "ordersChange", "ordersProduction",
] as const;

export type Right = (typeof RIGHTS)[number];

export const isRight = (r: unknown): r is Right => typeof r === "string" && (RIGHTS as readonly string[]).includes(r);

export const OFFICE_ROLES = "officeRoles";

interface RoleSettings {
  name: string;
  rights: readonly Right[];
  saleChangeDays: number | null;
  purchaseChangeDays: number | null;
}

export const BUILT_IN_ROLES: Readonly<Record<"accounts" | "supervisor", RoleSettings>> = {
  accounts: {
    name: "Accounts",
    rights: ["sales", "salesChange", "invoiceNumbers", "invoicePrices", "customers", "purchases", "purchasesChange", "money", "reports", "stockView", "prices", "orders", "ordersChange"],
    saleChangeDays: 3,
    purchaseChangeDays: 2,
  },
  supervisor: {
    name: "Stock & Production",
    rights: ["stockView", "stock", "production", "recipes", "ordersProduction"],
    saleChangeDays: null,
    purchaseChangeDays: null,
  },
};

export const MAX_CHANGE_DAYS = 365;
export const DAY_MS = 24 * 60 * 60 * 1000;

function roleFromDoc(id: string, doc: admin.firestore.DocumentData | undefined): RoleSettings | null {
  if (!doc) return id === "accounts" || id === "supervisor" ? BUILT_IN_ROLES[id] : null;
  if (doc.deleted === true) return null;
  const days = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_CHANGE_DAYS ? v : null);
  return {
    name: typeof doc.name === "string" && doc.name.trim() ? doc.name.trim() : id,
    rights: Array.isArray(doc.rights) ? doc.rights.filter(isRight) : [],
    saleChangeDays: days(doc.saleChangeDays),
    purchaseChangeDays: days(doc.purchaseChangeDays),
  };
}

export interface OfficeCaller {
  uid: string;
  name: string;
  /** The role id — "admin" for Admin. */
  role: string;
  isAdmin: boolean;
  rights: ReadonlySet<Right>;
  saleChangeDays: number | null;
  purchaseChangeDays: number | null;
}

/**
 * The signed-in, approved, active office user, refused unless they hold at least ONE of the
 * rights asked for (Admin holds them all).
 */
export async function requireRight(request: CallableRequest, ...anyOf: Right[]): Promise<OfficeCaller> {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const db = admin.firestore();
  const user = (await db.collection("users").doc(request.auth.uid).get()).data();
  const denied = () => {
    logger.warn("access refused (office right)", {kind: "access", fn: process.env.FUNCTION_TARGET ?? null, uid: request.auth?.uid ?? null, role: user?.role ?? null, status: user?.status ?? null, isActive: user?.isActive ?? null, needed: anyOf});
    return new HttpsError("permission-denied", "You don't have permission to do this.");
  };
  if (!user || user.deleted === true || user.isActive !== true || user.status !== "approved" || typeof user.role !== "string") throw denied();
  const name = typeof user.name === "string" ? user.name : "";
  const role = user.role;
  if (role === "admin") {
    return {uid: request.auth.uid, name, role, isAdmin: true, rights: new Set(RIGHTS), saleChangeDays: null, purchaseChangeDays: null};
  }
  // Website roles never reach the office rights.
  if (role === "salesperson" || role === "distributor" || role === "dealer") throw denied();
  const roleDoc = (await db.collection(OFFICE_ROLES).doc(role).get()).data();
  const settings = roleFromDoc(role, roleDoc);
  if (!settings) throw denied();
  const extra = Array.isArray(user.extraRights) ? user.extraRights.filter(isRight) : [];
  const rights = new Set<Right>([...settings.rights, ...extra]);
  if (!anyOf.some((r) => rights.has(r))) throw denied();
  return {uid: request.auth.uid, name, role, isAdmin: false, rights, saleChangeDays: settings.saleChangeDays, purchaseChangeDays: settings.purchaseChangeDays};
}

/** Milliseconds of a Firestore Timestamp (or null). */
export function millisOf(v: unknown): number | null {
  if (v instanceof Date) return v.getTime();
  if (v && typeof v === "object" && typeof (v as {toMillis?: unknown}).toMillis === "function") return (v as {toMillis(): number}).toMillis();
  return null;
}

/**
 * Refuses a cancel once the role's time limit has passed (Gaurav, 22 Dec 2026: purchases
 * 2 days, sales 3 days for Accounts). After that only an Admin can do it.
 */
export function assertWithinChangeWindow(caller: OfficeCaller, savedAt: unknown, days: number | null, what: string): void {
  if (caller.isAdmin || days === null) return;
  const at = millisOf(savedAt);
  if (at !== null && Date.now() < at + days * DAY_MS) return;
  const limit = days === 0 ? "once it's saved" : `${days} day${days === 1 ? "" : "s"} after it's saved`;
  throw new HttpsError("permission-denied", `Only an Admin can change ${what} now: your role allows it only up to ${limit}.`);
}
