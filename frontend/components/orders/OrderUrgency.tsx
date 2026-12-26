"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { canChangeUrgency } from "@/lib/orderStatus";
import { setOrderUrgency } from "@/lib/services/orderService";
import { useAuth } from "@/lib/useAuth";
import { URGENCIES, asUrgency, mostUrgent, urgencyLabel, type Urgency } from "@/lib/urgency";
import type { OrderLine } from "@/types/order";

/** What the urgency window needs from an order (works for every order list's row type). */
export type UrgencyOrder = { id: string; distributorName: string; status: string; lines?: OrderLine[]; urgencyBySku?: Record<string, string> };

const STYLE: Record<Urgency, string> = {
  very_urgent: "bg-danger/10 text-danger",
  urgent: "bg-warning/15 text-warning",
  regular: "bg-textSecondary/10 text-textSecondary",
};

const current = (o: UrgencyOrder, l: OrderLine): Urgency => asUrgency(o.urgencyBySku?.[l.sku] ?? l.urgency);

/** The order's most urgent need, and a Change button while it can still change. */
export function OrderUrgencyCell({ order, onChange }: { order: UrgencyOrder; onChange: () => void }) {
  if (!order.lines?.length) return <span className="text-textSecondary">—</span>;
  const top = order.lines.map((l) => current(order, l)).reduce(mostUrgent, "regular" as Urgency);
  return (
    <div className="flex items-center gap-2">
      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STYLE[top]}`}>{urgencyLabel(top)}</span>
      {canChangeUrgency(order.status) ? (
        <button type="button" onClick={onChange} className="text-xs font-medium text-accent hover:underline">
          Change
        </button>
      ) : null}
    </div>
  );
}

/** Change how soon each product is needed, after the order is placed (until dispatch). */
export function OrderUrgencyModal({ order, onClose }: { order: UrgencyOrder; onClose: () => void }) {
  const { userData } = useAuth();
  const lines = order.lines ?? [];
  const start = Object.fromEntries(lines.map((l) => [l.sku, current(order, l)])) as Record<string, Urgency>;
  const [value, setValue] = useState<Record<string, Urgency>>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = lines.some((l) => value[l.sku] !== start[l.sku]);

  const save = async () => {
    if (!userData?.uid || !changed) return;
    setBusy(true);
    setError(null);
    try {
      await setOrderUrgency(order.id, value, { uid: userData.uid, name: userData.name ?? "", role: userData.role ?? "" });
      onClose();
    } catch {
      setError("Couldn't save. The order may have been dispatched already.");
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      title={`How soon it's needed: ${order.distributorName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} isLoading={busy} disabled={!changed}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-textSecondary">Short stock goes to Very urgent first, then Urgent, then Regular. This can change until the order is dispatched.</p>
      <table className="w-full text-sm">
        <tbody>
          {lines.map((l) => (
            <tr key={l.sku} className="border-b border-border last:border-0">
              <td className="py-2 pr-3">
                <p className="text-textPrimary">{l.productName}</p>
                <p className="text-xs text-textSecondary">
                  {l.packLabel} · {l.packs} {l.packs === 1 ? "pack" : "packs"}
                </p>
              </td>
              <td className="py-2 text-right">
                <select
                  value={value[l.sku]}
                  onChange={(e) => setValue((v) => ({ ...v, [l.sku]: e.target.value as Urgency }))}
                  aria-label={`How soon ${l.productName} is needed`}
                  className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-textPrimary outline-none focus:border-accent"
                >
                  {URGENCIES.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label} ({u.hint})
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error ? (
        <p className="mt-3 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
