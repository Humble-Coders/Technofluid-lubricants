import { X } from "lucide-react";
import { useState } from "react";
import { PrintNameBox } from "@/components/PrintNameBox";
import { saveProductNames, type StockItem } from "@/services/stockService";

/**
 * A product's names (Gaurav, 16 Dec 2026): the print name — what new invoices print — picked from
 * its own name and its other names, and the other names themselves. Kept on the product's
 * stock, so every pack size shares them. Admin changes them; everyone sees what it prints as.
 */
export function ProductNames({ pool, canEdit }: { pool: StockItem | null; canEdit: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!pool) return <p className="text-caption text-ink-subtle">Open Stock once to set up this product's stock, then its names can be set.</p>;

  const own = pool.name;
  const others = pool.otherNames;
  const save = async (otherNames: string[], printName: string | null) => {
    setError(null);
    setBusy(true);
    try {
      await saveProductNames(pool.id, otherNames, printName && printName.toLowerCase() !== own.toLowerCase() ? printName : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const printName = pool.printName ?? own;

  if (!canEdit) {
    return (
      <div>
        <p>{printName}</p>
        {others.length ? <p className="text-caption text-ink-subtle">Also called {others.join(", ")}</p> : null}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <PrintNameBox
        value={pool.printName}
        options={[own, ...others]}
        disabled={busy}
        onPick={(n) => void save(others, n)}
        onAdd={(n) => void save([...others, n], n)}
      />
      {others.length ? (
        <div className="flex flex-wrap gap-1.5">
          {others.map((n) => (
            <span key={n} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-alt py-0.5 pr-1 pl-2.5 text-label text-ink">
              {n}
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${n}`}
                title="Remove this name"
                className="rounded-full p-0.5 text-ink-subtle hover:bg-line-row hover:text-ink"
                onClick={() => void save(others.filter((x) => x !== n), printName === n ? null : printName)}
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <p className="text-caption text-ink-subtle">New invoices print this name. Type to pick another, or add a new one.</p>
      {error ? <p className="text-caption text-danger">{error}</p> : null}
    </div>
  );
}
