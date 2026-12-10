import clsx from "clsx";
import { ArrowLeftRight, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { formatQuantity, fromMilli, inOtherUnit, otherUnit, parseQuantityToMilli, type BaseUnit } from "@technofluid/core";
import { Input } from "@/components/ui";
import { unitWord } from "./stockFormat";

const milliOf = (t: string): number | null => {
  try {
    return t.trim() ? parseQuantityToMilli(t) : null;
  } catch {
    return null;
  }
};
const textOf = (milli: number) => String(fromMilli(milli));

/**
 * A quantity box for a stock item that can be typed in kg OR litres (client, 30 Nov 2026):
 * density links the two (kg = litres × density). The value the form keeps is always in the
 * item's own unit — so nothing else changes — and the other unit is shown underneath.
 * Items without a density (or counted in pieces) keep their single unit — for L / kg items a
 * small warning says the density is missing and where to add it.
 */
export function UnitQtyInput({
  value,
  onChange,
  baseUnit,
  densityKgPerL,
  id,
  ariaLabel,
  placeholder = "0",
  className,
  autoFocus,
  hint = true,
  onUnitChange,
  initialUnit,
}: {
  /** The quantity in the item's own unit, as text. */
  value: string;
  onChange: (baseText: string) => void;
  /** null = the item has no unit yet. */
  baseUnit: BaseUnit | null;
  densityKgPerL: number | null;
  id?: string;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  /** Show "= 860 kg" under the box. */
  hint?: boolean;
  /** Told when the person switches the unit they type in (production splits its recipe in it). */
  onUnitChange?: (unit: BaseUnit) => void;
  /** Start typing in this unit (when it is the other one and a density links them). */
  initialUnit?: BaseUnit | null;
}) {
  const alt = baseUnit ? otherUnit(baseUnit) : null;
  const canSwitch = Boolean(alt && densityKgPerL && densityKgPerL > 0);
  const noDensity = Boolean(alt && !canSwitch);
  const startOther = canSwitch && Boolean(initialUnit) && initialUnit === alt;
  const [inOther, setInOther] = useState(startOther);
  const [otherText, setOtherText] = useState(() => {
    const m = startOther ? milliOf(value) : null;
    const o = m !== null && baseUnit ? inOtherUnit(m, baseUnit, densityKgPerL) : null;
    return o ? textOf(o.milli) : "";
  });
  const typingOther = canSwitch && inOther;
  const shownUnit = typingOther ? (alt as BaseUnit) : baseUnit;

  const baseMilli = milliOf(value);
  const other = baseMilli !== null && baseUnit ? inOtherUnit(baseMilli, baseUnit, densityKgPerL) : null;

  const typeOther = (t: string) => {
    setOtherText(t);
    const m = milliOf(t);
    if (m === null || !alt) return onChange(t.trim() ? t : "");
    const back = inOtherUnit(m, alt, densityKgPerL);
    onChange(back ? textOf(back.milli) : t);
  };

  const toggle = () => {
    if (!canSwitch) return;
    if (!inOther) setOtherText(other ? textOf(other.milli) : "");
    const next = !inOther;
    setInOther(next);
    onUnitChange?.((next ? alt : baseUnit) as BaseUnit);
  };

  return (
    <div className={clsx("min-w-0", className)}>
      <div className="flex">
        <Input
          id={id}
          value={typingOther ? otherText : value}
          onChange={(e) => (typingOther ? typeOther(e.target.value) : onChange(e.target.value))}
          inputMode="decimal"
          placeholder={placeholder}
          className="num min-w-0 flex-1 [&_input]:rounded-r-none"
          aria-label={`${ariaLabel}${shownUnit ? ` in ${unitWord(shownUnit)}` : ""}`}
          autoFocus={autoFocus}
        />
        {canSwitch ? (
          <button
            type="button"
            onClick={toggle}
            title={`Type in ${unitWord(typingOther ? (baseUnit as BaseUnit) : (alt as BaseUnit))} instead`}
            className="inline-flex h-8 min-w-14 items-center justify-center gap-1 rounded-r-control border border-l-0 border-line-strong bg-surface-alt px-2 text-label font-medium text-ink hover:bg-accent-50 hover:text-accent"
          >
            {shownUnit ? unitWord(shownUnit) : "-"}
            <ArrowLeftRight className="size-3 opacity-60" aria-hidden />
          </button>
        ) : (
          <span className="inline-flex h-8 min-w-10 items-center justify-center rounded-r-control border border-l-0 border-line-strong bg-surface-alt px-2.5 text-label text-ink-muted">
            {baseUnit ? unitWord(baseUnit) : "-"}
          </span>
        )}
      </div>
      {hint && canSwitch && baseMilli !== null && baseUnit ? (
        <p className="num mt-0.5 text-caption text-ink-subtle">
          = {typingOther ? formatQuantity(baseMilli, baseUnit) : other ? formatQuantity(other.milli, other.unit) : ""}
          {typingOther ? " (stock is kept in " + unitWord(baseUnit) + ")" : ""}
        </p>
      ) : null}
      {noDensity && baseUnit && alt ? (
        <p
          className="mt-0.5 flex items-center gap-1 text-caption text-warning"
          title={`This item has no density (kg per litre), so it can only be typed in ${unitWord(baseUnit)}. The Admin adds it in To fill in → Material density; then ${unitWord(alt)} works too.`}
        >
          <TriangleAlert className="size-3 shrink-0" aria-hidden />
          <span>No density, so no {unitWord(alt)}</span>
        </p>
      ) : null}
    </div>
  );
}
