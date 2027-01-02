import { PrintNameBox } from "@/components/PrintNameBox";
import { useState } from "react";
import { PACKING_PARTS, partItem } from "@technofluid/core";
import { Banner, Button, Field, Input, Select } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useDraft } from "@/lib/drafts";
import { saveStockItem, type StockItem } from "@/services/stockService";

/**
 * Add or edit a raw material, consumable, premix or blend (a premix's/blend's recipe is
 * changed from its panel, with approval). (Product stock pools come from the
 * products, so they aren't edited here.) The server checks names/codes are unique and
 * that the unit doesn't change once the item has stock history.
 */
export function StockItemForm({
  item,
  onDone,
}: {
  item: StockItem | null;
  /** Called with the saved item's id, or null when cancelled. */
  onDone: (itemId: string | null) => void;
}) {
  const [kind, setKind] = useState<"raw_material" | "consumable" | "premix" | "blend">(
    item?.kind === "consumable" || item?.kind === "premix" || item?.kind === "blend" ? item.kind : "raw_material",
  );
  const coded = kind !== "consumable";
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const { role } = useStaff();
  // An item imported without a unit keeps none until an Admin sets it.
  const unitless = Boolean(item && !item.unitSet);
  const [baseUnit, setBaseUnit] = useState<"" | StockItem["baseUnit"]>(unitless ? "" : (item?.baseUnit ?? "L"));
  const [density, setDensity] = useState(item?.givenDensityKgPerL != null ? String(item.givenDensityKgPerL) : "");
  const [aliases, setAliases] = useState((item?.aliases ?? []).join(", "));
  // Print name (Gaurav, 16 Dec): one of its name, recipe code and other names.
  const [printName, setPrintName] = useState<string | null>(item?.printName ?? null);
  const aliasList = aliases
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  const nameOptions = [name.trim(), coded ? code.trim() : "", ...aliasList].filter(Boolean);
  const printValid = printName === null || nameOptions.some((o) => o.toLowerCase() === printName.toLowerCase());
  // Packing items: empty weight for gross weight. Blank = Gaurav's Sheet1 value (if any), else 0.
  const [weight, setWeight] = useState(item?.emptyWeightGrams != null ? String(item.emptyWeightGrams) : "");
  const sheetGrams = item ? (PACKING_PARTS.find((p) => partItem(p, [{ ...item }])?.id === item.id)?.sheetGrams ?? null) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasHistory = Boolean(item?.lastMovementAt) || (item?.onHandMilli ?? 0) !== 0;

  // Unsaved work is remembered when leaving the screen (3 Jan 2027).
  const draft = useDraft(
    `stockItem:${item?.id ?? "new"}`,
    { kind, name, code, baseUnit, density, aliases, printName, weight },
    {
      what: "stock item",
      restore: (d) => {
        setKind(d.kind);
        setName(d.name);
        setCode(d.code);
        setBaseUnit(d.baseUnit);
        setDensity(d.density);
        setAliases(d.aliases);
        setPrintName(d.printName);
        setWeight(d.weight);
      },
    },
  );
  const done = (itemId: string | null) => {
    draft.clear();
    onDone(itemId);
  };

  const save = async () => {
    setError(null);
    if (!name.trim()) return setError("Enter a name.");
    const d = density.trim() ? Number(density) : null;
    if (d !== null && (!Number.isFinite(d) || d < 0.3 || d > 3)) return setError("Density is between 0.3 and 3 kg per litre.");
    const w = kind === "consumable" && weight.trim() ? Number(weight) : null;
    if (w !== null && (!Number.isFinite(w) || w < 0 || w > 1_000_000)) return setError("Empty weight is in grams, 0 or more.");
    setBusy(true);
    try {
      const { itemId } = await saveStockItem({
        ...(item ? { itemId: item.id } : { kind }),
        name: name.trim(),
        code: coded && code.trim() ? code.trim() : null,
        baseUnit: baseUnit || null,
        densityKgPerL: d,
        aliases: aliasList,
        printName: printValid && printName && printName.toLowerCase() !== name.trim().toLowerCase() ? printName : null,
        ...(kind === "consumable" ? { emptyWeightGrams: w } : {}),
      });
      done(itemId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form
      ref={draft.ref}
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") done(null);
      }}
    >
      <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 pb-4">
        {draft.notice}
        {item ? null : (
          <Field label="Kind" htmlFor="si-kind">
            <Select id="si-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="raw_material">Raw material (base oil, additive…)</option>
              <option value="consumable">Consumable (can, cap, carton…)</option>
              <option value="premix">Premix (base oil + polymer, made here)</option>
              <option value="blend">Blend (house base oil, made here)</option>
            </Select>
          </Field>
        )}
        <Field label="Name" htmlFor="si-name">
          <Input id="si-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={80} />
        </Field>
        {coded ? (
          <Field label="Recipe code" htmlFor="si-code" help="The short name used in recipes, e.g. w150.">
            <Input id="si-code" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" maxLength={24} />
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Counted in"
            htmlFor="si-unit"
            help={
              hasHistory
                ? "Fixed: it has stock history."
                : unitless && role !== "admin"
                  ? "Only an Admin can set the unit."
                  : unitless
                    ? "Not set yet. Choose it to start counting."
                    : undefined
            }
          >
            <Select
              id="si-unit"
              value={baseUnit}
              onChange={(e) => setBaseUnit(e.target.value as typeof baseUnit)}
              disabled={hasHistory || (unitless && role !== "admin")}
            >
              {unitless ? <option value="">Not set</option> : null}
              <option value="L">Litres</option>
              <option value="kg">Kilograms</option>
              <option value="piece">Pieces</option>
            </Select>
          </Field>
          <Field label="Density kg/L" htmlFor="si-density">
            <Input id="si-density" value={density} onChange={(e) => setDensity(e.target.value)} inputMode="decimal" placeholder="0.87" className="num" />
          </Field>
        </div>
        {kind === "consumable" ? (
          <Field
            label="Empty weight (grams)"
            htmlFor="si-weight"
            optional
            help={sheetGrams !== null ? `Used for the gross weight of packs. Blank = Sheet1's ${sheetGrams} g.` : "Used for the gross weight of packs. Blank counts as 0."}
          >
            <Input id="si-weight" value={weight} onChange={(e) => setWeight(e.target.value)} inputMode="decimal" placeholder={sheetGrams !== null ? String(sheetGrams) : "e.g. 250"} className="num w-40" />
          </Field>
        ) : null}
        <Field label="Other names" htmlFor="si-aliases" help="Comma-separated, e.g. W 150, 150N.">
          <Input id="si-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
        </Field>
        <Field label="Print name" htmlFor="si-print" help="What bills, invoices and reports print. Type to pick one of its names, or add a new one.">
          <PrintNameBox
            id="si-print"
            value={printValid ? printName : null}
            options={nameOptions}
            onPick={setPrintName}
            onAdd={(n) => {
              setAliases([...aliasList, n].join(", "));
              setPrintName(n);
            }}
          />
        </Field>
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line pt-4">
        <Button variant="ghost" onClick={() => done(null)} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {busy ? "Saving…" : item ? "Save" : "Add item"}
        </Button>
      </div>
    </form>
  );
}
