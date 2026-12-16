import { useEffect, useMemo, useState } from "react";
import { averageCosts, type AverageCost, type CostPrices, type PurchaseLinesForAverage, type PurchaseMovementForAverage } from "@technofluid/core";
import { watchActivePurchaseLines, watchPurchaseMovements, watchStockCosts, type StockCost } from "@/services/costService";
import type { LoadState } from "./useProducts";

export interface CostData {
  /** Saved cost prices by stock item id (Admin-typed). */
  costs: Map<string, StockCost>;
  /** Running average cost by stock item id (changes on every purchase). */
  averages: Map<string, AverageCost>;
  /** For cost calculations: the typed price, else the running average. */
  prices: CostPrices;
}

/**
 * Cost prices and running averages of raw materials and packing (Sharnya, 16 Dec 2026) — Admin
 * only. Pass `enabled: false` for any other role: nothing is read (the rules would refuse).
 */
export function useCostPrices(enabled: boolean): LoadState<CostData> | null {
  const [costs, setCosts] = useState<Map<string, StockCost> | null>(null);
  const [moves, setMoves] = useState<PurchaseMovementForAverage[] | null>(null);
  const [bills, setBills] = useState<PurchaseLinesForAverage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const fail = (e: Error) => setError(e.message);
    const stops = [watchStockCosts(setCosts, fail), watchPurchaseMovements(setMoves, fail), watchActivePurchaseLines(setBills, fail)];
    return () => stops.forEach((s) => s());
  }, [enabled]);
  return useMemo(() => {
    if (!enabled) return null;
    if (error) return { status: "error", message: error };
    if (!costs || !moves || !bills) return { status: "loading" };
    const start = new Map<string, number>();
    for (const [id, c] of costs) if (c.firstCostPaise !== null) start.set(id, c.firstCostPaise);
    const averages = averageCosts(moves, bills, start);
    const typed = new Map<string, number>();
    for (const [id, c] of costs) if (c.costPaise !== null) typed.set(id, c.costPaise);
    const avg = new Map([...averages].map(([id, a]) => [id, a.avgPaise]));
    return { status: "ready", data: { costs, averages, prices: { typed, bills: avg } } };
  }, [enabled, error, costs, moves, bills]);
}
