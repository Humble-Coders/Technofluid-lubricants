import { Plus, X } from "lucide-react";
import { useState } from "react";
import { CHARGE_ERROR_TEXT, CHARGE_LABELS, chargesError, chargesName, formatINR, MAX_CHARGE_LABEL_LENGTH, MAX_CHARGES, rupeesToPaise, type Charge } from "@technofluid/core";
import { Button, IconButton, Input, MoneyInput } from "@/components/ui";

/** One charge as typed: a name and an amount in rupees (empty amount = not used). */
export interface ChargeRow {
  key: number;
  label: string;
  amount: string;
}

let nextKey = 1;
export const chargeRow = (label = "", amount = ""): ChargeRow => ({ key: nextKey++, label, amount });

/** Rows to show for saved charges; one empty "Freight" row when there are none (as the old freight box). */
export const rowsFromCharges = (cs: readonly Charge[], emptyLabel = "Freight"): ChargeRow[] =>
  cs.length ? cs.map((c) => chargeRow(c.label, String(c.amountPaise / 100))) : [chargeRow(emptyLabel)];

/**
 * The charges in the rows (rows with no amount are left out), or the first problem in
 * plain words. `totalPaise` is NaN while there's a problem.
 */
export function chargesFromRows(rows: readonly ChargeRow[]): { charges: Charge[]; totalPaise: number; error: string | null } {
  const charges: Charge[] = [];
  for (const r of rows) {
    if (!r.amount.trim()) continue;
    let p: number;
    try {
      p = rupeesToPaise(r.amount);
    } catch {
      return { charges, totalPaise: NaN, error: "A charge amount isn't a number." };
    }
    if (p === 0) continue;
    if (!r.label.trim()) return { charges, totalPaise: NaN, error: "Give each charge a name, e.g. Freight or Loading." };
    charges.push({ label: r.label.replace(/\s+/g, " ").trim(), amountPaise: p });
  }
  const code = chargesError(charges);
  if (code) return { charges, totalPaise: NaN, error: CHARGE_ERROR_TEXT[code] };
  return { charges, totalPaise: charges.reduce((s, c) => s + c.amountPaise, 0), error: null };
}

/** A short list of named charges (Freight, Loading, Labour…), each with its amount. */
export function ChargesEditor({
  id,
  title,
  help,
  rows,
  onChange,
  error,
  emptyLabel = "Freight",
  allowEmpty = false,
  autoFocus = false,
}: {
  id: string;
  title: string;
  help?: string;
  rows: ChargeRow[];
  onChange: (rows: ChargeRow[]) => void;
  error?: string | null;
  /** The name of the one row left when the rest are removed. */
  emptyLabel?: string;
  /** Removing the last row leaves none (the caller then shows its own "add" link). */
  allowEmpty?: boolean;
  /** Put the cursor in the first name when the list first shows. */
  autoFocus?: boolean;
}) {
  // A row added with "Add a charge" takes the cursor, so its name is typed into it.
  const [focusKey, setFocusKey] = useState<number | null>(autoFocus ? (rows[0]?.key ?? null) : null);
  const set = (key: number, patch: Partial<ChargeRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const used = new Set(rows.map((r) => r.label.trim().toLowerCase()));
  const nextName = CHARGE_LABELS.find((l) => !used.has(l.toLowerCase())) ?? "";
  return (
    <div className="space-y-1.5">
      <p className="text-label font-medium text-ink">
        {title}
        {help ? <span className="font-normal text-ink-subtle"> · {help}</span> : null}
      </p>
      <datalist id={`${id}-names`}>
        {CHARGE_LABELS.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      {rows.map((r, i) => (
        <div key={r.key} className="flex items-center gap-2">
          <Input
            value={r.label}
            onChange={(e) => set(r.key, { label: e.target.value })}
            list={`${id}-names`}
            maxLength={MAX_CHARGE_LABEL_LENGTH}
            placeholder="Freight, Loading…"
            className="min-w-0 flex-1"
            autoFocus={r.key === focusKey}
            aria-label={`${title}: charge ${i + 1} name`}
          />
          <MoneyInput value={r.amount} onChange={(e) => set(r.key, { amount: e.target.value })} placeholder="0" className="w-28 shrink-0" aria-label={`${title}: charge ${i + 1} amount, rupees`} />
          {allowEmpty || rows.length > 1 || r.amount || r.label !== emptyLabel ? (
            <IconButton size="sm" label={`Remove charge ${i + 1}`} onClick={() => onChange(rows.length > 1 || allowEmpty ? rows.filter((x) => x.key !== r.key) : [chargeRow(emptyLabel)])}>
              <X />
            </IconButton>
          ) : (
            <span className="size-7 shrink-0" aria-hidden />
          )}
        </div>
      ))}
      {error ? <p className="text-caption text-danger">{error}</p> : null}
      {rows.length < MAX_CHARGES ? (
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus />}
          onClick={() => {
            const row = chargeRow(nextName);
            setFocusKey(row.key);
            onChange([...rows, row]);
          }}
        >
          Add a charge
        </Button>
      ) : null}
    </div>
  );
}

/** A bill's before-GST charges in a table cell: their names, and each amount when there are several. */
export function ChargesLabel({ charges }: { charges: readonly Charge[] }) {
  return (
    <>
      {chargesName(charges)}
      {charges.length > 1 ? <span className="block text-caption text-ink-muted">{charges.map((c) => `${c.label} ${formatINR(c.amountPaise)}`).join(" · ")}</span> : null}
    </>
  );
}
