import { useState } from "react";
import { Banner, Button, FormError, Input, Select } from "@/components/ui";
import { setProductsTax } from "@/services/productEditService";
import type { Product } from "@/services/productService";

/** GST slabs the product functions accept (GST 2.0, Sept 2025). */
const SLABS = [0, 5, 18, 40];
export const hasFullHsn = (p: Product) => /^(\d{6}|\d{8})$/.test(p.hsnCode ?? "");

/**
 * Asked while billing (Sharnya, 22 Dec 2026): every product on the invoice needs a 6- or 8-digit
 * HSN code and its GST rate, or the e-invoice would be refused. One row per product (all its pack
 * sizes get the same code); saving puts them on the product, so they're never asked again.
 * Someone without "Change products" can only fill in what's missing — never change it.
 */
export function MissingTaxDetails({ missing, allProducts, canChangeProducts }: { missing: Product[]; allProducts: Product[]; canChangeProducts: boolean }) {
  // One row per product (product key), not per pack.
  const rows = [...new Map(missing.map((p) => [p.productKey || p.sku, p])).values()];
  const [values, setValues] = useState<Record<string, { hsn: string; gst: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!rows.length) return null;

  const keyOf = (p: Product) => p.productKey || p.sku;
  const valueOf = (p: Product) => values[keyOf(p)] ?? { hsn: p.hsnCode ?? "", gst: String(p.gstPct) };

  const save = async (p: Product) => {
    const v = valueOf(p);
    const hsn = v.hsn.replace(/\s/g, "");
    if (!/^(\d{6}|\d{8})$/.test(hsn)) return setError(`${p.name}: the HSN code must be 6 or 8 digits.`);
    setBusy(keyOf(p));
    setError(null);
    try {
      // Every pack size of this product that's still missing it.
      const skus = allProducts.filter((x) => keyOf(x) === keyOf(p) && !hasFullHsn(x)).map((x) => x.sku);
      await setProductsTax(skus.length ? skus : [p.sku], { hsnCode: hsn, gstPct: Number(v.gst) }, "Filled in while billing", !canChangeProducts);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Banner tone="warning" className="mt-4" title={`HSN code and GST rate needed for ${rows.length} product${rows.length === 1 ? "" : "s"}`}>
      <p className="mb-2">Needed on every invoice and for the e-invoice. Saved on the product, so it's asked only once. Check with your CA if unsure.</p>
      <div className="space-y-2">
        {rows.map((p) => {
          const v = valueOf(p);
          return (
            <div key={keyOf(p)} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium text-ink" title={`${p.name} ${p.grade}`}>
                {p.name} {p.grade}
              </span>
              <Input
                value={v.hsn}
                onChange={(e) => setValues((x) => ({ ...x, [keyOf(p)]: { ...v, hsn: e.target.value } }))}
                placeholder="HSN (6 or 8 digits)"
                inputMode="numeric"
                maxLength={8}
                className="num w-40"
                aria-label={`HSN code for ${p.name}`}
              />
              <Select value={v.gst} onChange={(e) => setValues((x) => ({ ...x, [keyOf(p)]: { ...v, gst: e.target.value } }))} aria-label={`GST rate for ${p.name}`} className="w-24">
                {SLABS.map((r) => (
                  <option key={r} value={String(r)}>
                    {r}%
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="primary" loading={busy === keyOf(p)} onClick={() => void save(p)}>
                Save
              </Button>
            </div>
          );
        })}
      </div>
      {error ? <FormError>{error}</FormError> : null}
    </Banner>
  );
}
