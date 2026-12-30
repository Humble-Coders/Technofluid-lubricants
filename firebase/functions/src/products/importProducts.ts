import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {
  buildPublicCatalogDoc,
  type PublicCatalogProduct,
} from "./buildPublicCatalogDoc";
import {
  currentPrices,
  isPriceField,
  legacyPriceDeletes,
  pricesRef,
  PRICES_COLLECTION,
} from "./prices";
import { validateProductRow, type ProductRowInput } from "./validateProductRow";

type ImportRow = ProductRowInput & { rowNumber: number };

type ValidatedRow = { rowNumber: number; product: ProductRowInput };
type InvalidRow = { rowNumber: number; reason: string };

/**
 * Commits Firestore writes in chunks of ≤500 ops (batch limit).
 */
async function commitInChunks(
  db: admin.firestore.Firestore,
  ops: ((batch: admin.firestore.WriteBatch) => void)[],
): Promise<void> {
  const CHUNK_SIZE = 500;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = db.batch();
    ops.slice(i, i + CHUNK_SIZE).forEach((op) => op(batch));
    await batch.commit();
  }
}

export const importProducts = onCall(
  { region: "us-central1" },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "unauthenticated");
    }

    const callerDoc = await admin
      .firestore()
      .collection("users")
      .doc(request.auth.uid)
      .get();

    if (callerDoc.data()?.role !== "admin") {
      throw new HttpsError("permission-denied", "permission-denied");
    }

    const rows = request.data?.rows as ImportRow[] | undefined;
    if (!Array.isArray(rows)) {
      throw new HttpsError("invalid-argument", "rows must be an array");
    }

    const seenSkus = new Set<string>();
    const validated: ValidatedRow[] = [];
    const invalid: InvalidRow[] = [];

    for (const row of rows) {
      const result = validateProductRow(row, seenSkus);
      if (result.valid) {
        validated.push({ rowNumber: row.rowNumber, product: result.product });
      } else {
        invalid.push({ rowNumber: row.rowNumber, reason: result.reason });
      }
    }

    const db = admin.firestore();
    const existingSnap = await db.collection("products").get();
    const existingBySku = new Map(
      existingSnap.docs.map((d) => [d.id, d.data()]),
    );
    const existingPricesBySku = new Map(
      (await db.collection(PRICES_COLLECTION).get()).docs.map((d) => [d.id, d.data()]),
    );

    let created = 0;
    let updated = 0;
    const now = FieldValue.serverTimestamp();

    const productOps: ((batch: admin.firestore.WriteBatch) => void)[] = [];
    const affectedProductKeys = new Set<string>();

    // Full post-write product state, keyed by sku — the already-loaded
    // existing docs merged with this batch's updates. Used below to rebuild
    // public_catalog from every family's complete variant set (not just the
    // batch), without any extra Firestore reads.
    const mergedBySku = new Map<string, PublicCatalogProduct>(
      existingSnap.docs.map((d) => {
        const data = d.data();
        return [
          d.id,
          {
            productKey: data.productKey,
            product: data.product,
            category: data.category,
            segment: data.segment,
            orderableUnit: data.orderableUnit,
            active: data.active ?? true,
            deleted: data.deleted ?? false,
          },
        ];
      }),
    );

    // Fields an Admin changed in Technofluid Office (`appEdited`, set by
    // editProduct) belong to the office app now — the import keeps those
    // values and reports them, instead of overwriting them with the sheet's.
    const keptAppEdits: { sku: string; fields: string[] }[] = [];

    for (const { product: row } of validated) {
      const existing = existingBySku.get(row.sku);
      const isNew = !existing;
      const ref = db.collection("products").doc(row.sku);

      const sheetFields: Record<string, unknown> = {
        product: row.product,
        productKey: row.productKey,
        category: row.category,
        orderableUnit: row.orderableUnit,
        packQty: row.packQty,
        baseUnit: row.baseUnit,
        pricePer: row.pricePer,
        dealerPrice: row.dealerPrice,
        distributorPrice: row.distributorPrice,
        gstPct: row.gstPct,
        segment: row.segment,
      };

      const appEdited = new Set<string>(
        Array.isArray(existing?.appEdited) ? existing!.appEdited : [],
      );
      const existingPrices: Record<string, unknown> = { ...currentPrices(existingPricesBySku.get(row.sku), existing) };
      const existingValue = (field: string) =>
        isPriceField(field) ? existingPrices[field] : existing?.[field];
      // Only report fields where the sheet actually disagrees with the office value.
      const kept = Object.keys(sheetFields).filter(
        (f) => appEdited.has(f) && sheetFields[f] !== existingValue(f),
      );
      if (!isNew && kept.length > 0) keptAppEdits.push({ sku: row.sku, fields: kept });

      // Prices go to product_prices (admin/accounts only); everything else to products.
      const catalogFields: Record<string, unknown> = { updatedAt: now };
      const priceFields: Record<string, unknown> = isNew ? {} : { ...existingPrices };
      for (const [field, value] of Object.entries(sheetFields)) {
        if (!isNew && appEdited.has(field)) continue;
        if (isPriceField(field)) priceFields[field] = value;
        else catalogFields[field] = value;
      }
      const priceRef = pricesRef(db, row.sku);
      productOps.push((batch) => batch.set(priceRef, { ...priceFields, updatedAt: now }));
      // What the product looks like after this write (kept office values win).
      const effective = (field: string) =>
        field in catalogFields ? catalogFields[field] : existing?.[field];

      if (isNew) {
        created += 1;
        productOps.push((batch) =>
          batch.set(ref, {
            ...catalogFields,
            sku: row.sku,
            active: true,
            deleted: false,
            createdAt: now,
          }),
        );
      } else {
        updated += 1;
        productOps.push((batch) =>
          batch.set(ref, { ...catalogFields, ...legacyPriceDeletes() }, { merge: true }),
        );
      }

      const active = isNew ? true : (existing!.active ?? true);
      const deleted = isNew ? false : (existing!.deleted ?? false);
      mergedBySku.set(row.sku, {
        productKey: row.productKey,
        product: effective("product") as string,
        category: row.category,
        segment: effective("segment") as string,
        orderableUnit: effective("orderableUnit") as string,
        active,
        deleted,
      });

      affectedProductKeys.add(row.productKey);
      // A SKU's productKey may change on re-import; also rebuild the old family.
      const previousProductKey = existing?.productKey as string | undefined;
      if (previousProductKey && previousProductKey !== row.productKey) {
        affectedProductKeys.add(previousProductKey);
      }
    }

    await commitInChunks(db, productOps);

    // Group the full merged product state by productKey, then rebuild
    // public_catalog for each affected family from its complete current
    // variant set — not just this batch — so a partial import never drops a
    // family's other, not-reuploaded pack sizes.
    const familyProducts = new Map<string, PublicCatalogProduct[]>();
    for (const product of mergedBySku.values()) {
      const family = familyProducts.get(product.productKey) ?? [];
      family.push(product);
      familyProducts.set(product.productKey, family);
    }

    const catalogOps: ((batch: admin.firestore.WriteBatch) => void)[] = [];
    for (const productKey of affectedProductKeys) {
      const ref = db.collection("public_catalog").doc(productKey);
      const doc = buildPublicCatalogDoc(productKey, familyProducts.get(productKey) ?? []);
      if (doc) {
        catalogOps.push((batch) => batch.set(ref, doc));
      } else {
        catalogOps.push((batch) => batch.delete(ref));
      }
    }

    await commitInChunks(db, catalogOps);

    return {
      created,
      updated,
      skipped: invalid.length,
      invalid,
      families: affectedProductKeys.size,
      keptAppEdits,
    };
  },
);
