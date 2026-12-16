import { useEffect, useState } from "react";
import type { PricingSettings } from "@technofluid/core";
import { watchPricingSettings } from "@/services/pricingService";

/** Pricing % (Admin only). null while loading or when `enabled` is false. */
export function usePricingSettings(enabled: boolean): PricingSettings | null {
  const [s, setS] = useState<PricingSettings | null>(null);
  useEffect(() => {
    if (!enabled) return;
    return watchPricingSettings(setS, () => setS(null));
  }, [enabled]);
  return enabled ? s : null;
}
