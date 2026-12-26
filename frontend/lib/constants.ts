// File: frontend/lib/constants.ts
export const USER_ROLES = {
  ADMIN: "admin",
  SUPERVISOR: "supervisor",
  SALESPERSON: "salesperson",
  DISTRIBUTOR: "distributor",
  DEALER: "dealer",
} as const;

export const USER_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
} as const;

export const COLLECTIONS = {
  USERS: "users",
  DISTRIBUTORS: "distributors",
  DEALERS: "dealers",
  ORDERS: "orders",
  VISITS: "visits",
  PRODUCTS: "products",
  PRODUCT_PRICES: "product_prices",
  COUPONS: "coupons",
  RATE_LISTS: "rate_lists",
  PUBLIC_CATALOG: "public_catalog",
} as const;

export const DISTRIBUTOR_TYPES = {
  AUTOMOTIVE: "Automotive",
  INDUSTRIAL: "Industrial",
  COMBINED: "Combined",
} as const;

/** Maps each distributor type to the product categories it can carry. null = all categories (Combined). */
export const DISTRIBUTOR_TYPE_CATEGORIES: Record<string, string[] | null> = {
  // A product tagged "Both" is for every distributor (PRD §3).
  Automotive: ["Automotive", "Both"],
  Industrial: ["Industrial", "Both", "Metalworking", "Maintenance"],
  Combined: null,
} as const;

export const ROLE_ROUTES: Record<string, string> = {
  [USER_ROLES.ADMIN]: "/dashboard",
  [USER_ROLES.SALESPERSON]: "/dashboard",
  [USER_ROLES.SUPERVISOR]: "/dashboard",
  [USER_ROLES.DISTRIBUTOR]: "/dashboard",
  [USER_ROLES.DEALER]: "/dealer",
};
