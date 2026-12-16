import { useState } from "react";
import { formatINR, rupeesToPaise, type AverageCost } from "@technofluid/core";
import { Button, MoneyInput } from "@/components/ui";
import { saveCostPrice, type StockCost } from "@/services/costService";
import type { StockItem } from "@/services/stockService";
import { otherUnitPrice } from "./OtherUnitText";

const PER: Record<string, string> = { L: "per L", kg: "per kg", piece: "each" };
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/**
 * A raw material's / packing item's cost price (Sharnya & Gaurav, 16 Dec 2026), Admin only:
 *  - Cost price: what product costs are worked out from. Changes only when the Admin sets it.
 *  - Running average: (stock in hand value + purchase value) ÷ (stock in hand + quantity), after
 *    every purchase, by itself. "Use as cost price" copies it across.
 * All before GST, per base unit.
 */
export function CostPriceSection({ item, cost, average }: { item: StockItem; cost: StockCost | null; average: AverageCost | null }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const per = PER[item.baseUnit] ?? "";
  const current = cost?.costPaise ?? null;

  const save = async (paise: number | null) => {
    setError(null);
    setBusy(true);
    try {
      await saveCostPrice(item.id, paise);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    try {
      void save(rupeesToPaise(text));
    } catch {
      setError("Enter a price like 85 or 85.50.");
    }
  };
  const other = (p: number) => otherUnitPrice(p, item.baseUnit, item.densityKgPerL);

  return (
    <section className="mt-4">
      <p className="text-label text-ink-muted">Cost price (before GST)</p>
      {editing ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <MoneyInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={`Cost price ${per}`}
            className="w-32"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && text.trim()) submit();
              if (e.key === "Escape") setEditing(false);
            }}
          />
          <span className="text-label text-ink-muted">{per}</span>
          <Button size="sm" variant="primary" loading={busy} disabled={!text.trim()} onClick={submit}>
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <p className="num text-title font-semibold text-ink">
            {current === null ? <span className="text-body font-normal text-ink-muted">Not set yet</span> : `${formatINR(current)} ${per}`}
          </p>
          {current !== null && other(current) ? <p className="num text-caption text-ink-subtle">{other(current)}</p> : null}
          {current !== null && cost?.updatedAt ? (
            <p className="text-caption text-ink-subtle">
              Set {cost.updatedByName ? `by ${cost.updatedByName} ` : ""}on {day(cost.updatedAt)}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
            <button
              type="button"
              className="text-label font-medium whitespace-nowrap text-accent hover:underline"
              onClick={() => {
                setText(current !== null ? String(current / 100) : "");
                setError(null);
                setEditing(true);
              }}
            >
              {current === null ? "Set cost price" : "Change"}
            </button>
            {current !== null ? (
              <button type="button" className="text-label whitespace-nowrap text-ink-muted hover:underline" disabled={busy} onClick={() => void save(null)}>
                Clear
              </button>
            ) : null}
          </div>
        </>
      )}

      <div className="mt-3 rounded-control border border-line bg-surface-alt px-3 py-2">
        <p className="text-label text-ink-muted">Running average</p>
        {average ? (
          <>
            <p className="num text-body font-medium text-ink">
              {formatINR(average.avgPaise)} {per}
              {other(average.avgPaise) ? <span className="ml-1.5 text-caption font-normal text-ink-subtle">{other(average.avgPaise)}</span> : null}
            </p>
            <p className="text-caption text-ink-subtle">
              {average.lastPurchaseAt
                ? `After ${average.purchases} purchase${average.purchases === 1 ? "" : "s"}, last on ${day(new Date(average.lastPurchaseAt))}. Changes with every purchase.`
                : "The first cost price; no purchase since. Changes with every purchase."}
            </p>
            {average.avgPaise !== current && !editing ? (
              <button
                type="button"
                className="mt-1 text-label font-medium text-accent hover:underline disabled:opacity-50"
                disabled={busy}
                onClick={() => void save(average.avgPaise)}
              >
                Use as cost price
              </button>
            ) : null}
          </>
        ) : (
          <p className="text-caption text-ink-subtle">Starts with the first cost price or the first purchase.</p>
        )}
      </div>
      {error ? <p className="mt-1 text-caption text-danger">{error}</p> : null}
    </section>
  );
}
