// File: frontend/lib/services/pointsService.ts
import { doc, onSnapshot, type Unsubscribe } from "firebase/firestore";

import { db } from "@/lib/firebase";

/** A distributor's points (30 Dec 2026): 0 / 1 / 2 a pack received for Very urgent / Urgent / Regular. */
export type PointBalance = { points: number; packs: { very_urgent: number; urgent: number; regular: number } };

export function subscribePointBalance(distributorId: string, onChange: (b: PointBalance) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "pointBalances", distributorId),
    (snap) => {
      const x = snap.data() ?? {};
      const p = (x.packs ?? {}) as Record<string, unknown>;
      onChange({ points: Number(x.points ?? 0), packs: { very_urgent: Number(p.very_urgent ?? 0), urgent: Number(p.urgent ?? 0), regular: Number(p.regular ?? 0) } });
    },
    () => onChange({ points: 0, packs: { very_urgent: 0, urgent: 0, regular: 0 } }),
  );
}
