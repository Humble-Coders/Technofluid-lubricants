/**
 * Roles and rights in Technofluid Office (Sharnya, 22 Dec 2026 — "as in Humble Campaign").
 *
 *  - A ROLE is a named set of rights plus two time limits (how many days after saving a sale or
 *    a purchase bill may still be cancelled). Built in: Admin (everything, fixed), Accounts and
 *    Stock & Production; an Admin can change those two and add more.
 *  - An ACCOUNT has one role, plus any extra rights ticked for that person only.
 *  - Admin-only work (accounts & roles, companies, settings, cash/bank registers, corrections)
 *    is not a right: only the Admin role does it.
 *
 * The server keeps its own copy (firebase/functions/src/auth/rights.ts) and the security rules
 * a third (firestore.rules → defaultRights); rights.test.ts checks the copies agree.
 * Pure — no Firebase, no UI.
 */

export const RIGHTS = [
  "sales",
  "salesChange",
  "invoiceNumbers",
  "invoicePrices",
  "customers",
  "purchases",
  "purchasesChange",
  "money",
  "reports",
  "stockView",
  "prices",
  "stock",
  "production",
  "recipes",
  "products",
  "costs",
  "approvals",
  "orders",
  "ordersChange",
  "ordersProduction",
] as const;

export type Right = (typeof RIGHTS)[number];

export const isRight = (r: unknown): r is Right => typeof r === "string" && (RIGHTS as readonly string[]).includes(r);

export interface RightInfo {
  label: string;
  help: string;
}

export const RIGHT_INFO: Record<Right, RightInfo> = {
  sales: { label: "Make sale invoices", help: "Make invoices, take payment at billing, see all sales." },
  salesChange: { label: "Cancel sale invoices", help: "Only for the days set on the role." },
  invoiceNumbers: { label: "Choose invoice numbers", help: "Set the next number, pick a number on a sale, use a skipped number, enter an old bill." },
  invoicePrices: { label: "Change prices on an invoice", help: "Type a different price for one pack, for that invoice only." },
  customers: { label: "Add and change customers & suppliers", help: "Their details, GSTIN and opening balances." },
  purchases: { label: "Enter purchase bills", help: "Including reading a bill with AI." },
  purchasesChange: { label: "Cancel purchase bills", help: "Only for the days set on the role." },
  money: { label: "Money in & out and expenses", help: "Payments received and made, expenses." },
  reports: { label: "Reports and statements", help: "Sales, money owed, stock value, party statements." },
  stockView: { label: "See stock and products", help: "Stock on hand, stock diary, products and recipes." },
  prices: { label: "See selling prices", help: "Dealer and distributor prices. Off = no money shown." },
  stock: { label: "Record stock in & out", help: "Daily stock journal, corrections, stock items." },
  production: { label: "Production", help: "Ask to make products." },
  recipes: { label: "Ask for recipe changes", help: "An Admin or someone with Approve approves them." },
  products: { label: "Change products and selling prices", help: "Add and edit products, prices, GST, To fill in." },
  costs: { label: "See and set cost prices", help: "Cost of raw materials and packing, cost to make products." },
  approvals: { label: "Approve requests", help: "Recipe changes and production requests." },
  orders: { label: "See website orders", help: "Orders from distributors and salespeople on the website." },
  ordersChange: { label: "Change website orders", help: "Accept, move along, cancel; change how soon products are needed." },
  ordersProduction: { label: "Move orders through production", help: "See what to make, mark orders In production and Ready to dispatch. Products only: no distributors or prices." },
};

/** The rights by what they cover, in the order the screens show them. */
export const RIGHT_GROUPS: readonly { label: string; rights: readonly Right[] }[] = [
  { label: "Sales", rights: ["sales", "salesChange", "invoiceNumbers", "invoicePrices", "customers"] },
  { label: "Purchases", rights: ["purchases", "purchasesChange"] },
  { label: "Money", rights: ["money", "reports"] },
  { label: "Stock", rights: ["stockView", "prices", "stock", "production", "recipes"] },
  { label: "Products & approvals", rights: ["products", "costs", "approvals"] },
  { label: "Website orders", rights: ["orders", "ordersChange", "ordersProduction"] },
];

export const ADMIN_ROLE_ID = "admin";

export interface RoleSettings {
  name: string;
  rights: readonly Right[];
  /** Days after saving that a sale may still be cancelled (null = no limit). */
  saleChangeDays: number | null;
  /** Days after saving that a purchase bill may still be cancelled (null = no limit). */
  purchaseChangeDays: number | null;
}

/**
 * The two built-in roles as they work today (PRD §2), used until an Admin saves them.
 * Accounts' limits are Gaurav's (22 Dec 2026): purchases 2 days, sales 3 days.
 */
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

/** What one signed-in person may do. */
export interface Access {
  roleId: string;
  roleName: string;
  isAdmin: boolean;
  rights: ReadonlySet<Right>;
  saleChangeDays: number | null;
  purchaseChangeDays: number | null;
}

/** A role document as stored (officeRoles/{id}); anything malformed is read as nothing. */
export function roleFromDoc(id: string, doc: Record<string, unknown> | null | undefined): RoleSettings | null {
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

/**
 * An account's access: Admin = every right and no limits; anyone else = their role's rights
 * plus their own extra rights. Null when the role doesn't exist (or was removed).
 */
export function accessOf(roleId: string, roleDoc: Record<string, unknown> | null | undefined, extraRights: unknown): Access | null {
  if (roleId === ADMIN_ROLE_ID) {
    return { roleId, roleName: "Admin", isAdmin: true, rights: new Set(RIGHTS), saleChangeDays: null, purchaseChangeDays: null };
  }
  const role = roleFromDoc(roleId, roleDoc);
  if (!role) return null;
  const extra = Array.isArray(extraRights) ? extraRights.filter(isRight) : [];
  return {
    roleId,
    roleName: role.name,
    isAdmin: false,
    rights: new Set([...role.rights, ...extra]),
    saleChangeDays: role.saleChangeDays,
    purchaseChangeDays: role.purchaseChangeDays,
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether something saved at `savedAtMs` can still be changed, for a limit of `days`
 * (null = no limit): open until exactly `days` × 24 hours after it was saved.
 */
export function changeWindow(savedAtMs: number | null, days: number | null, nowMs: number): { open: boolean; untilMs: number | null } {
  if (days === null) return { open: true, untilMs: null };
  if (savedAtMs === null || !Number.isFinite(savedAtMs)) return { open: false, untilMs: null };
  const untilMs = savedAtMs + days * DAY_MS;
  return { open: nowMs < untilMs, untilMs };
}

/** "3 days" / "1 day" / "No limit" — for the role screens. */
export function daysLabel(days: number | null): string {
  if (days === null) return "No limit";
  if (days === 0) return "Not after saving";
  return `${days} day${days === 1 ? "" : "s"}`;
}
