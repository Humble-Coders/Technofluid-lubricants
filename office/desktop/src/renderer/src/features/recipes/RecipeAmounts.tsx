import clsx from "clsx";
import { useState } from "react";
import { amountsFromPercents, amountsIn, batchIn, convert, percentsFromAmounts, type RecipeUnit } from "@technofluid/core";
import { Input } from "@/components/ui";

export interface AmountLine {
  key: string | number;
  code: string;
  /** The material's density; null = not known (then it can't be shown in the other unit). */
  densityKgPerL: number | null;
  /** The material isn't in the stock list. */
  unknown?: boolean;
}

/** The amounts, kept in one unit: the one the batch was last typed in. */
export interface Amounts {
  basis: RecipeUnit;
  /** Each line, in `basis`, in the same order as the lines. */
  qty: number[];
}

const show = (n: number) => String(Math.round(n * 1000) / 1000);
const parse = (t: string): number | null => {
  const s = t.trim().replace(/,/g, "");
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const UNITS: readonly { unit: RecipeUnit; title: string; word: string }[] = [
  { unit: "L", title: "In litres", word: "litres" },
  { unit: "kg", title: "In kg", word: "kg" },
];

/**
 * A recipe as amounts, in two blocks side by side: litres and kg (Gaurav, 10 Dec 2026). Type a
 * line in either block and its partner follows (kg = litres × the material's density). Type the
 * batch in either block and it's split by the recipe's percentages in THAT unit: 100 kg of
 * Warping Oil 22 → 44 + 44 + 12 kg, with the litres worked out per material. Controlled: the
 * amounts live with the caller.
 */
export function RecipeAmounts({
  lines,
  amounts,
  recipePercents,
  onChange,
  disabled = false,
}: {
  lines: readonly AmountLine[];
  amounts: Amounts;
  /** The recipe a typed batch is split by. */
  recipePercents: readonly (number | null)[];
  /** `from` says whether a line or the batch was typed. */
  onChange: (next: Amounts, from: "line" | "batch") => void;
  disabled?: boolean;
}) {
  const densities = lines.map((l) => l.densityKgPerL);
  const { basis, qty } = amounts;

  return (
    <div className="grid grid-cols-2 gap-2">
      {UNITS.map(({ unit, title, word }) => {
        const values = amountsIn(qty, basis, unit, densities);
        const complete = values.every((v) => v !== null);
        const shares = complete ? percentsFromAmounts(values as number[]) : values.map(() => null);
        const total = batchIn(qty, basis, unit, densities);
        const missing = lines.filter((_, i) => values[i] === null).map((l) => l.code);
        return (
          <Block key={unit} title={title} unit={unit} active={basis === unit}>
            {lines.map((line, i) => {
              const v = values[i];
              const canType = unit === basis || Boolean(line.densityKgPerL);
              const pct = shares[i] === null ? (qty[i] ? "" : "no %") : `${shares[i]}%`;
              const sub =
                unit === "kg"
                  ? [pct, line.densityKgPerL ? `${line.densityKgPerL} kg/L` : line.unknown ? "not in stock list" : "no density"].filter(Boolean).join(" · ")
                  : pct;
              return (
                <AmountRow key={line.key} code={line.code} sub={sub} warn={unit === "kg" && !line.densityKgPerL}>
                  {v === null || v === undefined || !canType ? (
                    <span
                      className="block text-right text-caption text-warning"
                      title={`Without a density there's no figure in ${word}. The Admin adds it in To fill in → Material density.`}
                    >
                      no {unit}
                    </span>
                  ) : (
                    <NumberBox
                      value={v}
                      unit={unit}
                      label={`${line.code} in ${word}`}
                      disabled={disabled}
                      onValue={(n) => {
                        const q = convert(n, unit, basis, line.densityKgPerL);
                        if (q !== null) onChange({ basis, qty: qty.map((x, j) => (j === i ? q : x)) }, "line");
                      }}
                    />
                  )}
                </AmountRow>
              );
            })}
            <TotalRow label="Batch">
              {/* Always typeable: splitting a batch by the percentages needs no density. */}
              <NumberBox
                value={total}
                unit={unit}
                label={`Batch in ${word}`}
                strong
                whole
                disabled={disabled}
                emptyTitle={`No density for ${missing.join(", ")}, so this batch can't be worked out in ${word}. Type one to split it by the percentages.`}
                onValue={(t) => onChange({ basis: unit, qty: amountsFromPercents(recipePercents, t) }, "batch")}
              />
            </TotalRow>
          </Block>
        );
      })}
    </div>
  );
}

function Block({ title, unit, active, children }: { title: string; unit: string; active: boolean; children: React.ReactNode }) {
  return (
    <div className={clsx("min-w-0 overflow-hidden rounded-control border bg-surface", active ? "border-accent/40" : "border-line")}>
      <p className="flex items-center justify-between border-b border-line-row bg-surface-alt px-2.5 py-1.5 text-caption font-semibold text-ink-muted">
        <span>{title}</span>
        <span className="font-normal" title={active ? "The batch was typed in this unit, so the recipe's percentages apply here." : undefined}>
          {active ? `% by ${unit}` : unit}
        </span>
      </p>
      {children}
    </div>
  );
}

function AmountRow({ code, sub, warn = false, children }: { code: string; sub: string; warn?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_72px] items-center gap-2 border-b border-line-row px-2.5 py-1.5">
      <div className="min-w-0">
        <p className="font-mono text-label break-all text-ink">{code}</p>
        {sub ? <p className={clsx("num text-caption leading-tight", warn ? "text-warning" : "text-ink-subtle")}>{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

function TotalRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_72px] items-center gap-2 bg-surface-alt px-2.5 py-1.5">
      <p className="text-label font-semibold text-ink">{label}</p>
      {children}
    </div>
  );
}

/**
 * A number box that keeps what's being typed ("12.") and reports each valid value as it's typed.
 * A `whole` (batch) box reports only on Enter or leaving it, and never 0, so the in-between
 * figures ("1", "10") aren't applied while typing "100".
 */
function NumberBox({
  value,
  unit,
  label,
  onValue,
  disabled,
  strong = false,
  whole = false,
  emptyTitle,
}: {
  /** null = can't be worked out: the box is empty but can still be typed in. */
  value: number | null;
  /** Shown on an empty box. */
  emptyTitle?: string;
  unit: string;
  label: string;
  onValue: (n: number) => void;
  disabled?: boolean;
  strong?: boolean;
  whole?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && (parse(draft) === null || (whole && parse(draft) === 0));
  const commit = () => {
    const n = draft === null ? null : parse(draft);
    if (whole && n !== null && n > 0) onValue(n);
    setDraft(null);
  };
  return (
    <Input
      aria-label={label}
      value={draft ?? (value === null ? "" : show(value))}
      placeholder={value === null ? "—" : undefined}
      inputMode="decimal"
      disabled={disabled}
      invalid={bad}
      title={
        bad
          ? whole
            ? "Type a batch above 0."
            : "Type a number, 0 or more."
          : value === null
            ? emptyTitle
            : whole
              ? `${show(value)} ${unit}. Press Enter to apply.`
              : `${show(value)} ${unit}`
      }
      onFocus={(e) => {
        setDraft(value === null ? "" : show(value));
        e.currentTarget.select();
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (whole && e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parse(e.target.value);
        if (!whole && n !== null) onValue(n);
      }}
      className={clsx("num [&_input]:h-7 [&_input]:px-1.5 [&_input]:text-right", strong && "[&_input]:font-semibold")}
    />
  );
}
