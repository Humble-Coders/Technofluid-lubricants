// File: frontend/lib/api/prices.ts
import { FunctionsError, httpsCallable } from "firebase/functions";

import { functions } from "@/lib/firebase";

/** One pack size's price on one price list (paise, before GST). */
export type TierPrice = { packPricePaise: number; listPricePaise: number; pricePer: string };

export type MyPriceRow = {
  sku: string;
  name: string;
  packLabel: string;
  segment: string;
  baseUnit: string;
  gstPct: number;
  /** Present only for logins that may see Dealer prices; null when none is set yet. */
  dealer?: TierPrice | null;
  /** Present only for logins that may see Distributor prices; null when none is set yet. */
  distributor?: TierPrice | null;
  /** Whether it can be ordered (the distributor's type and allotted products); absent for the office. */
  canOrder?: boolean;
};

export type MyPrices = { tiers: ("Dealer" | "Distributor")[]; rows: MyPriceRow[] };

/**
 * The office app's prices on the price lists this login may see (worked out on the server).
 * A salesperson passes the distributor they're ordering for, to learn what can be ordered.
 */
export async function getMyPrices(distributorId?: string): Promise<MyPrices> {
  try {
    const { data } = await httpsCallable<{ distributorId?: string }, MyPrices>(functions, "getMyPrices")(distributorId ? { distributorId } : {});
    return data;
  } catch (error) {
    if (error instanceof FunctionsError && error.code === "functions/permission-denied") throw new Error("Prices aren't shown for your login.");
    throw new Error("Couldn't load prices. Please try again.");
  }
}
