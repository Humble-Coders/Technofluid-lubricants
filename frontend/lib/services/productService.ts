// File: frontend/lib/services/productService.ts
import {
  collection,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from "firebase/firestore";

import { COLLECTIONS } from "@/lib/constants";
import { db } from "@/lib/firebase";
import type { Product } from "@/types/product";

/**
 * The real product catalogue (the office app's product master), one entry per product:
 * all pack sizes of a product share its `productKey` (26 Dec 2026; it used to fall back to
 * 15 demo products). `category` carries the segment (Automotive / Industrial / Both) that
 * decides which distributors see it. Prices are not in the catalogue, so `basePrice` is 0.
 */
export function subscribeActiveProducts(
  onChange: (products: Product[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, COLLECTIONS.PRODUCTS), where("deleted", "!=", true)),
    (querySnap) => {
      const byKey = new Map<string, Product>();
      querySnap.docs.forEach((d) => {
        const x = d.data();
        if (x.active === false) return;
        const key = String(x.productKey || d.id);
        if (byKey.has(key)) return;
        const name = [x.product, x.grade].filter((v) => typeof v === "string" && v.trim()).join(" ");
        byKey.set(key, {
          id: key,
          name: name || key,
          basePrice: 0,
          unit: String(x.baseUnit ?? ""),
          category: x.segment ? String(x.segment) : undefined,
          isActive: true,
          createdAt: x.createdAt ?? null,
          updatedAt: x.updatedAt ?? null,
        });
      });
      onChange([...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)));
    },
    (error) => onError?.(error),
  );
}
