import { collection, onSnapshot, query, where, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";
import type { Product } from "./productService";
import { newRequestId } from "./stockService";

/**
 * Services on invoices (3 Jan 2027): labour, testing, repair… A saved list, picked on a
 * sale like a product. Written only by the saveService function. On a sale a service's
 * sku is "svc:<id>".
 */
export const SERVICE_SKU_PREFIX = "svc:";
export const SERVICE_GST_RATES = [0, 5, 12, 18, 28, 40];
export const SERVICE_UNITS = ["Job", "Hour", "Day", "Month", "Visit", "Sample", "Nos"];

export interface ServiceRow {
  id: string;
  name: string;
  sacCode: string;
  gstPct: number;
  /** Price for one unit (paise), or null = typed on each invoice. */
  pricePaise: number | null;
  unit: string;
  active: boolean;
}

export interface ServiceInput {
  name: string;
  sacCode: string;
  gstPct: number;
  pricePaise: number | null;
  unit: string;
}

export function watchServices(onChange: (rows: ServiceRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "services"), where("deleted", "==", false)),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              name: typeof x.name === "string" ? x.name : "",
              sacCode: typeof x.sacCode === "string" ? x.sacCode : "",
              gstPct: typeof x.gstPct === "number" ? x.gstPct : 18,
              pricePaise: typeof x.pricePaise === "number" ? x.pricePaise : null,
              unit: typeof x.unit === "string" && x.unit ? x.unit : "Job",
              active: x.active !== false,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    onError,
  );
}

export async function saveService(input: ServiceInput, opts: { serviceId?: string; active?: boolean } = {}): Promise<{ serviceId: string }> {
  try {
    const fn = httpsCallable<Record<string, unknown>, { serviceId: string }>(functions, "saveService");
    const r = await fn({ requestId: newRequestId(), ...input, ...(opts.serviceId ? { serviceId: opts.serviceId } : {}), ...(opts.active !== undefined ? { active: opts.active } : {}) });
    return r.data;
  } catch (e) {
    throw new Error(await friendlyError(e));
  }
}

/** A service shaped like a product, so the sale screen can list and price it the same way. */
export function serviceAsProduct(s: ServiceRow): Product {
  return {
    sku: `${SERVICE_SKU_PREFIX}${s.id}`,
    name: s.name,
    grade: "",
    productKey: "",
    category: "service",
    packLabel: s.unit,
    packQty: 1,
    baseUnit: "piece",
    pricePer: null,
    dealerPricePaise: s.pricePaise,
    distributorPricePaise: s.pricePaise,
    gstPct: s.gstPct,
    hsnCode: s.sacCode,
    segment: null,
    densityKgPerL: null,
    recipe: [],
    recipeAlternates: [],
    active: s.active,
    fromMaster: false,
    isService: true,
  };
}
