"use client";

import { useEffect, useState } from "react";

import { previewOrder, type OrderLineInput } from "@/lib/api/orders";
import type { OrderQuote } from "@/types/order";

type Result = { key: string; quote: OrderQuote | null; error: string | null };

/**
 * What the order comes to, priced on the server as the lines change (a short pause after
 * the last change, so typing a quantity doesn't send a request per key). The answer is kept
 * with the request it belongs to, so an older answer never shows for newer lines.
 */
export function useOrderQuote(lines: OrderLineInput[], distributorId: string | undefined, couponCode: string | null) {
  const usable = lines.filter((l) => l.sku && Number.isInteger(l.packs) && l.packs > 0);
  const ready = usable.length > 0 && usable.length === lines.length;
  const key = ready ? JSON.stringify({ lines: usable, distributorId: distributorId ?? null, couponCode }) : "";
  const [result, setResult] = useState<Result>({ key: "", quote: null, error: null });

  useEffect(() => {
    if (!key) return;
    const { lines: ls, distributorId: dId, couponCode: code } = JSON.parse(key) as { lines: OrderLineInput[]; distributorId: string | null; couponCode: string | null };
    let live = true;
    const t = setTimeout(() => {
      previewOrder({ lines: ls, ...(dId ? { distributorId: dId } : {}), ...(code ? { couponCode: code } : {}) })
        .then((quote) => live && setResult({ key, quote, error: null }))
        .catch((e: unknown) => live && setResult({ key, quote: null, error: e instanceof Error ? e.message : "Couldn't price the order." }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);

  const current = key !== "" && result.key === key;
  return { quote: current ? result.quote : null, error: current ? result.error : null, isLoading: key !== "" && !current };
}
