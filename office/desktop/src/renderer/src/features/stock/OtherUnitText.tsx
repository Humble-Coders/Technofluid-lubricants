import clsx from "clsx";
import { useMemo } from "react";
import { formatQuantity, inOtherUnit, type BaseUnit } from "@technofluid/core";
import { useStockItems } from "@/hooks/useStock";

/**
 * Stock is kept in each item's own unit; wherever a quantity is shown, the other unit (kg ↔ L,
 * by density) is shown with it (client, 30 Nov 2026). Nothing shows for pieces, for zero, or
 * while an item has no density.
 */

/** Density (kg per litre) of every stock item that has one, by item id. */
export function useDensities(): Map<string, number> {
  const items = useStockItems();
  return useMemo(() => {
    const m = new Map<string, number>();
    if (items.status === "ready") for (const i of items.data) if (i.unitSet && i.densityKgPerL && i.densityKgPerL > 0) m.set(i.id, i.densityKgPerL);
    return m;
  }, [items]);
}

/** "1,760 kg" (or "−1,760 kg" when signed); `inline` puts it in brackets on the same line. */
export function OtherUnitText({
  milli,
  unit,
  density,
  signed = false,
  inline = false,
  className,
}: {
  milli: number;
  unit: BaseUnit | string;
  density: number | null | undefined;
  signed?: boolean;
  inline?: boolean;
  className?: string;
}) {
  if (milli === 0 || (unit !== "L" && unit !== "kg")) return null;
  const o = inOtherUnit(Math.abs(milli), unit, density ?? null);
  if (!o) return null;
  const text = `${signed ? (milli < 0 ? "−" : "+") : milli < 0 ? "−" : ""}${formatQuantity(o.milli, o.unit)}`;
  return inline ? (
    <span className={clsx("num text-ink-subtle", className)}>({text})</span>
  ) : (
    <span className={clsx("num block text-caption text-ink-subtle", className)}>{text}</span>
  );
}
