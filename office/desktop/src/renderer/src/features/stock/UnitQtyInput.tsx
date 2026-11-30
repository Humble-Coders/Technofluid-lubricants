import clsx from "clsx";
import { ArrowLeftRight } from "lucide-react";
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
 * Items without a density (or counted in pieces) keep their single unit.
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
}) {
  const alt = baseUnit ? otherUnit(baseUnit) : null;
  const canSwitch = Boolean(alt && densityKgPerL && densityKgPerL > 0);
  const [inOther, setInOther] = useState(false);
  const [otherText, setOtherText] = useState("");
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
    setInOther((v) => !v);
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
    </div>
  );
}
