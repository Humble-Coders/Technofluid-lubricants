import { RIGHTS, changeWindow, type Access as CoreAccess, type Right } from "@technofluid/core";
import {
  BarChart3,
  KeyRound,
  BellRing,
  Boxes,
  Building2,
  ClipboardCheck,
  LayoutDashboard,
  MapPin,
  Package,
  ReceiptIndianRupee,
  Settings,
  Store,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  MessageSquareText,
  type LucideIcon,
} from "lucide-react";

/**
 * Who can use Technofluid Office, and which screens each person sees.
 *
 * Since 22 Dec 2026 (Sharnya, "as in Humble Campaign") everything goes by RIGHTS: each account
 * has a role (Admin, Accounts, Stock & Production, or one an Admin made) plus extra rights of
 * its own — see @technofluid/core rights.ts. Admin holds every right; Accounts & roles,
 * Companies and Settings are Admin only.
 *
 * This only decides what is SHOWN. The real gate is Firestore security rules and the
 * Cloud Functions, which check the rights again on every read/write.
 */

export type Access = CoreAccess;
export type { Right };

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Shown to anyone holding at least one of these rights; "admin" = the Admin role only. */
  rights: readonly Right[] | "admin";
  /** Section heading the item sits under in the sidebar. */
  group: "Overview" | "Sales" | "Stock" | "Money" | "Admin";
  /** Shortcut digit (Ctrl/⌘ + n). */
  shortcut?: string;
}

/** Every right: the Dashboard is for anyone who can sign in. */
const RIGHT_ANY: readonly Right[] = RIGHTS;

export const NAV: readonly NavItem[] = [
  { path: "/", label: "Dashboard", icon: LayoutDashboard, rights: RIGHT_ANY, group: "Overview", shortcut: "1" },

  { path: "/sales", label: "Sales & invoices", icon: ReceiptIndianRupee, rights: ["sales", "salesChange"], group: "Sales", shortcut: "2" },
  { path: "/customers", label: "Customers & suppliers", icon: Users, rights: ["customers"], group: "Sales", shortcut: "3" },
  { path: "/orders", label: "Orders & production", icon: ShoppingBag, rights: ["orders", "ordersChange", "ordersProduction"], group: "Sales" },
  { path: "/website-accounts", label: "Distributors & dealers", icon: Store, rights: "admin", group: "Sales" },
  { path: "/field", label: "Field visits", icon: MapPin, rights: "admin", group: "Sales" },
  { path: "/enquiries", label: "Enquiries", icon: MessageSquareText, rights: ["orders", "ordersChange"], group: "Sales" },

  { path: "/products", label: "Products", icon: Package, rights: ["stockView", "products", "costs"], group: "Stock", shortcut: "4" },
  { path: "/stock", label: "Stock", icon: Boxes, rights: ["stockView", "stock"], group: "Stock", shortcut: "5" },

  { path: "/payments", label: "Money in & out", icon: Wallet, rights: ["money"], group: "Money" },
  { path: "/purchases", label: "Suppliers & purchases", icon: Truck, rights: ["purchases", "purchasesChange"], group: "Money" },
  { path: "/expenses", label: "Expenses", icon: ShoppingCart, rights: ["money"], group: "Money" },
  { path: "/reports", label: "Reports", icon: BarChart3, rights: ["reports"], group: "Money", shortcut: "6" },

  { path: "/approvals", label: "Approvals", icon: BellRing, rights: ["approvals"], group: "Admin" },
  { path: "/team", label: "Accounts & roles", icon: KeyRound, rights: "admin", group: "Admin" },
  { path: "/companies", label: "Companies", icon: Building2, rights: "admin", group: "Admin" },
  { path: "/to-fill", label: "To fill in", icon: ClipboardCheck, rights: ["products"], group: "Admin" },
  { path: "/settings", label: "Settings", icon: Settings, rights: "admin", group: "Admin" },
];

function allowed(access: Access, item: NavItem): boolean {
  if (item.rights === "admin") return access.isAdmin;
  return access.isAdmin || item.rights.some((r) => access.rights.has(r));
}

export function navFor(access: Access): NavItem[] {
  return NAV.filter((item) => allowed(access, item));
}

export function canOpen(access: Access, path: string): boolean {
  const item = NAV.find((n) => (n.path === "/" ? path === "/" : path === n.path || path.startsWith(`${n.path}/`)));
  return item ? allowed(access, item) : false;
}

/** Selling prices and money amounts (off for Stock & Production). */
export function canSeePrices(access: Access): boolean {
  return access.rights.has("prices");
}

/** Recording stock in & out. The stock functions check again. */
export function canEditStock(access: Access): boolean {
  return access.rights.has("stock");
}

/** Asking for a recipe change; Admin (or Approve requests) approves (17 Oct 2026). */
export function canChangeRecipe(access: Access): boolean {
  return access.rights.has("recipes");
}

/** Changing products and selling prices. The product functions check again. */
export function canEditProducts(access: Access): boolean {
  return access.rights.has("products");
}

/** Cost prices of raw materials and packing, and what products cost to make (16 Dec 2026). */
export function canSeeCosts(access: Access): boolean {
  return access.rights.has("costs");
}

/**
 * Whether this person may cancel a saved sale or purchase bill now (Gaurav, 22 Dec 2026:
 * Accounts — purchases 2 days, sales 3 days; after that only an Admin). `show` = the menu item
 * appears at all; `hint` says why it's locked. The cancel functions check again.
 */
export function cancelAccess(access: Access, kind: "sale" | "purchase", savedAt: Date | null, now = Date.now()): { show: boolean; allowed: boolean; hint?: string } {
  const right: Right = kind === "sale" ? "salesChange" : "purchasesChange";
  if (!access.rights.has(right)) return { show: false, allowed: false };
  const days = kind === "sale" ? access.saleChangeDays : access.purchaseChangeDays;
  const w = changeWindow(savedAt ? savedAt.getTime() : null, access.isAdmin ? null : days, now);
  if (w.open) return { show: true, allowed: true };
  const limit = days === 0 ? "once it's saved" : `${days} day${days === 1 ? "" : "s"} after saving`;
  return { show: true, allowed: false, hint: `Only an Admin can cancel it now. Your role allows it up to ${limit}.` };
}
