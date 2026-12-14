import { useEffect, useMemo, useState } from "react";
import {
  watchMovements,
  watchStockItems,
  withDensities,
  type MovementFilter,
  type StockItem,
  type StockMovement,
} from "@/services/stockService";
import type { LoadState } from "./useProducts";
import { watchProducts } from "@/services/productService";
import { useLoadingSignal } from "@/lib/screenLoading";

/**
 * Live list of stock items (product pools, raw materials, consumables, premixes, blends), each
 * with the density in use (measured → calculated → given, Gaurav 14 Dec 2026). Product stock
 * takes its recipe from its product, so the products are watched too.
 */
export function useStockItems(): LoadState<StockItem[]> {
  const [items, setItems] = useState<LoadState<StockItem[]>>({ status: "loading" });
  const [recipes, setRecipes] = useState<ReadonlyMap<string, readonly string[]> | null>(null);
  useEffect(
    () =>
      watchStockItems(
        (data) => setItems({ status: "ready", data }),
        (err) => setItems({ status: "error", message: err.message }),
      ),
    [],
  );
  useEffect(
    () =>
      watchProducts(
        { withPrices: false },
        (products) => {
          const m = new Map<string, readonly string[]>();
          for (const p of products) if (p.productKey && p.recipe.length > 0 && !m.has(p.productKey)) m.set(p.productKey, p.recipe);
          setRecipes(m);
        },
        // Without the products, product stock just keeps its given density.
        () => setRecipes(new Map()),
      ),
    [],
  );
  const state = useMemo<LoadState<StockItem[]>>(
    () => (items.status === "ready" ? (recipes ? { status: "ready", data: withDensities(items.data, recipes) } : { status: "loading" }) : items),
    [items, recipes],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}

/** Live diary lines for one item, one business date, or the latest N. Pass null to skip. */
export function useMovements(filter: MovementFilter | null): LoadState<StockMovement[]> {
  const [state, setState] = useState<LoadState<StockMovement[]>>({ status: "loading" });
  const key = filter ? JSON.stringify(filter) : null;
  useEffect(() => {
    if (!key) return;
    setState({ status: "loading" });
    return watchMovements(
      JSON.parse(key) as MovementFilter,
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
    );
  }, [key]);
  useLoadingSignal(state.status === "loading" && key !== null);
  return state;
}
