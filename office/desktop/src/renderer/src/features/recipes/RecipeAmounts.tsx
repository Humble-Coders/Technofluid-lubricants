import clsx from "clsx";
import { useState } from "react";
import { batchKg, kgOf, litresOf, percentsFromLitres, scaleBatch } from "@technofluid/core";
import { Input } from "@/components/ui";

export interface AmountLine {
  key: string | number;
  code: string;
  /** The material's density; null = not known (then it has no kg figure). */
  densityKgPerL: number | null;
  /** The material isn't in the stock list. */
  unknown?: boolean;
}

const show = (n: number) => String(Math.round(n * 1000) / 1000);
const parse = (t: string): number | null => {
  const s = t.trim().replace(/,/g, "");
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * A recipe as amounts, in two blocks side by side: litres and kg (Gaurav, 10 Dec 2026). Change
 * any figure in either block and its partner follows (kg = litres × the material's density);
 * the batch box at the bottom of each block scales every line, keeping the recipe. Controlled:
 * the amounts live with the caller, always in litres (recipes are by volume).
 */
export function RecipeAmounts({
  lines,
  litres,
  onChange,
  disabled = false,
}: {
  lines: readonly AmountLine[];
  /** Litres of each line, in the same order as `lines`. */
  litres: readonly number[];
  onChange: (litres: number[]) => void;
  disabled?: boolean;
}) {
  const densities = lines.map((l) => l.densityKgPerL);
  const totalL = litres.reduce((s, l) => s + l, 0);
  const totalKg = batchKg(litres, densities);
  const percents = percentsFromLitres(litres);
  const setLine = (i: number, l: number) => onChange(litres.map((x, j) => (j === i ? l : x)));
  const missingDensity = lines.filter((l, i) => litres[i]! > 0 && !l.densityKgPerL).map((l) => l.code);

  return (
    <div className="grid grid-cols-2 gap-2">
      <Block title="In litres" unit="L">
        {lines.map((line, i) => (
          <AmountRow key={line.key} code={line.code} sub={percents[i] === null ? "no %" : `${percents[i]}%`}>
            <NumberBox value={litres[i]!} unit="L" label={`${line.code} in litres`} disabled={disabled} onValue={(l) => setLine(i, l)} />
          </AmountRow>
        ))}
        <TotalRow label="Batch">
          <NumberBox
            value={totalL}
            unit="L"
            label="Batch in litres"
            strong
            whole
            disabled={disabled || totalL <= 0}
            onValue={(l) => onChange(scaleBatch(litres, totalL, l))}
          />
        </TotalRow>
      </Block>

      <Block title="In kg" unit="kg">
        {lines.map((line, i) => {
          const kg = kgOf(litres[i]!, line.densityKgPerL);
          return (
            <AmountRow key={line.key} code={line.code} sub={line.densityKgPerL ? `${line.densityKgPerL} kg/L` : line.unknown ? "not in stock list" : "no density"} warn={!line.densityKgPerL}>
              {kg === null ? (
                <span
                  className="block text-right text-caption text-warning"
                  title="Without a density there's no kg figure. The Admin adds it in To fill in → Material density."
                >
                  no kg
                </span>
              ) : (
                <NumberBox
                  value={kg}
                  unit="kg"
                  label={`${line.code} in kg`}
                  disabled={disabled}
                  onValue={(k) => setLine(i, litresOf(k, line.densityKgPerL) ?? litres[i]!)}
                />
              )}
            </AmountRow>
          );
        })}
        <TotalRow label="Batch">
          {totalKg === null ? (
            <span className="block text-right text-caption text-warning" title={`No density for ${missingDensity.join(", ")}, so the batch has no kg figure.`}>
              no kg
            </span>
          ) : (
            <NumberBox
              value={totalKg}
              unit="kg"
              label="Batch in kg"
              strong
              whole
              disabled={disabled || totalKg <= 0}
              onValue={(k) => onChange(scaleBatch(litres, totalKg, k))}
            />
          )}
        </TotalRow>
      </Block>
    </div>
  );
}

function Block({ title, unit, children }: { title: string; unit: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-control border border-line bg-surface">
      <p className="flex items-center justify-between border-b border-line-row bg-surface-alt px-2.5 py-1.5 text-caption font-semibold text-ink-muted">
        <span>{title}</span>
        <span className="font-normal">{unit}</span>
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
        <p className={clsx("num text-caption leading-tight", warn ? "text-warning" : "text-ink-subtle")}>{sub}</p>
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
 * A `whole` (batch) box reports only on Enter or leaving it, and never 0 — scaling the batch
 * through the in-between figures ("1", "10", "0") would lose the recipe.
 */
function NumberBox({
  value,
  unit,
  label,
  onValue,
  disabled,
  strong = false,
  whole = false,
}: {
  value: number;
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
      value={draft ?? show(value)}
      inputMode="decimal"
      disabled={disabled}
      invalid={bad}
      title={bad ? (whole ? "Type a batch above 0." : "Type a number, 0 or more.") : whole ? `${show(value)} ${unit}. Press Enter to apply.` : `${show(value)} ${unit}`}
      onFocus={(e) => {
        setDraft(show(value));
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
