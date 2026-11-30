/**
 * Turns what the AI read off a supplier's bill into a draft of the New purchase form:
 * the supplier (by GSTIN, else by name), each line's stock item (by name, code or alias),
 * the quantity in that item's own unit (kg ↔ litres by its density when the bill uses the
 * other one), the value before GST and the GST %. Anything it can't place is left for the
 * person to pick, with a note saying why — the draft is always checked before saving.
 */

export interface ReadBillLine {
  description: string;
  hsn: string | null;
  quantity: number | null;
  unit: string | null;
  rate: number | null;
  taxableAmount: number | null;
  gstRatePercent: number | null;
}

export interface ReadBill {
  supplierName: string | null;
  supplierGstin: string | null;
  billNumber: string | null;
  billDate: string | null;
  lines: ReadBillLine[];
  freight: number | null;
  roundOff: number | null;
  totalAmount: number | null;
}

export interface BillParty {
  id: string;
  name: string;
  gstin: string | null;
}

export interface BillItem {
  id: string;
  name: string;
  code: string | null;
  aliases: readonly string[];
  baseUnit: "L" | "kg" | "piece";
  densityKgPerL: number | null;
}

export interface DraftLine {
  itemId: string | null;
  /** As printed — shown so the person can pick the item when it wasn't found. */
  description: string;
  /** Text for the form: quantity in the item's unit; value before GST in rupees; GST %. */
  qty: string;
  taxable: string;
  gst: string;
  /** Why something needs a look (item not found, unit converted / not convertible…). */
  note: string | null;
}

export interface PurchaseDraft {
  supplierId: string | null;
  supplierNote: string | null;
  billNo: string;
  billDate: string | null;
  lines: DraftLine[];
  freight: string;
  roundOff: string | null;
  supplierTotal: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "LTR", "Litres", "L" → L; "KGS" → kg; "NOS", "PCS" → piece; anything else → null. */
export function billUnit(u: string | null): "L" | "kg" | "piece" | null {
  const t = norm(u ?? "");
  if (["l", "ltr", "ltrs", "lt", "litre", "litres", "liter", "liters"].includes(t)) return "L";
  if (["kg", "kgs", "kilo", "kilogram", "kilograms"].includes(t)) return "kg";
  if (["nos", "no", "pcs", "pc", "piece", "pieces", "unit", "units", "drum", "drums", "can", "cans"].includes(t)) return "piece";
  return null;
}

/** The best stock item for a printed description: exact name/code/alias, else the longest one contained either way. */
export function matchBillItem<T extends BillItem>(description: string, items: readonly T[]): T | null {
  const d = norm(description);
  if (!d) return null;
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    for (const name of [item.name, item.code ?? "", ...item.aliases]) {
      const n = norm(name);
      if (n.length < 3) continue;
      const score = n === d ? 1000 + n.length : d.includes(n) || n.includes(d) ? Math.min(n.length, d.length) : 0;
      if (score > (best?.score ?? 0)) best = { item, score };
    }
  }
  return best && best.score >= 3 ? best.item : null;
}

export function matchBillSupplier<T extends BillParty>(read: { supplierName: string | null; supplierGstin: string | null }, parties: readonly T[]): T | null {
  const g = (read.supplierGstin ?? "").toUpperCase();
  if (g) {
    const byGstin = parties.find((p) => (p.gstin ?? "").toUpperCase() === g);
    if (byGstin) return byGstin;
  }
  const n = norm(read.supplierName ?? "");
  if (n.length < 3) return null;
  return parties.find((p) => norm(p.name) === n) ?? parties.find((p) => norm(p.name).length >= 4 && (n.includes(norm(p.name)) || norm(p.name).includes(n))) ?? null;
}

const money = (n: number | null) => (n === null ? "" : String(Math.round(n * 100) / 100));
const qtyText = (n: number) => String(Math.round(n * 1000) / 1000);

export function billToPurchaseDraft<P extends BillParty, I extends BillItem>(read: ReadBill, parties: readonly P[], items: readonly I[]): PurchaseDraft {
  const supplier = matchBillSupplier(read, parties);
  const lines: DraftLine[] = read.lines.map((l) => {
    const item = matchBillItem(l.description, items);
    const notes: string[] = [];
    let qty = l.quantity;
    const unit = billUnit(l.unit);
    if (!item) notes.push("Pick the item — no match in the stock list.");
    if (item && qty !== null && unit && unit !== item.baseUnit) {
      if (item.densityKgPerL && unit === "L" && item.baseUnit === "kg") {
        qty = qty * item.densityKgPerL;
        notes.push(`Bill says ${l.quantity} L — converted to kg at density ${item.densityKgPerL}.`);
      } else if (item.densityKgPerL && unit === "kg" && item.baseUnit === "L") {
        qty = qty / item.densityKgPerL;
        notes.push(`Bill says ${l.quantity} kg — converted to litres at density ${item.densityKgPerL}.`);
      } else {
        notes.push(`Bill says ${l.quantity} ${l.unit}; this item is counted in ${item.baseUnit} — check the quantity.`);
      }
    }
    const taxable = l.taxableAmount ?? (l.rate !== null && l.quantity !== null ? l.rate * l.quantity : null);
    if (taxable === null) notes.push("Type the value before GST.");
    return {
      itemId: item?.id ?? null,
      description: l.description,
      qty: qty === null ? "" : qtyText(qty),
      taxable: money(taxable),
      gst: l.gstRatePercent === null ? "" : String(l.gstRatePercent),
      note: notes.length ? notes.join(" ") : null,
    };
  });
  return {
    supplierId: supplier?.id ?? null,
    supplierNote: supplier ? null : read.supplierName ? `Supplier on the bill: ${read.supplierName}${read.supplierGstin ? ` (GSTIN ${read.supplierGstin})` : ""} — pick or add them.` : "Pick the supplier.",
    billNo: read.billNumber ?? "",
    billDate: read.billDate,
    lines,
    freight: money(read.freight),
    roundOff: read.roundOff === null ? null : money(read.roundOff),
    supplierTotal: money(read.totalAmount),
  };
}
