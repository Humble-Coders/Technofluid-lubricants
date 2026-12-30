import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Section } from "@/components/ui";
import { markSentToDealer, watchDealerListStates, type WebsiteOrder } from "@/services/orderService";

/**
 * The dealers an order was made for (from their lists), and whether their goods were sent on.
 * The office can mark it for the distributor (31 Dec 2026); the distributor and dealer are told.
 */
export function DealerSendOn({ order, canChange }: { order: WebsiteOrder; canChange: boolean }) {
  const [sent, setSent] = useState<Map<string, { onBehalf: boolean } | null>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = order.fromDealerLists.map((d) => d.id).join(",");
  useEffect(() => (ids ? watchDealerListStates(ids.split(","), setSent) : undefined), [ids]);

  if (!order.fromDealerLists.length) return null;
  const anyReceived = order.dispatches.some((d) => d.received);

  return (
    <Section title="Dealers">
      <ul className="divide-y divide-line-row rounded-sheet border border-line">
        {order.fromDealerLists.map((d) => {
          const s = sent.get(d.id);
          return (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{d.dealerName || "Dealer"}</span>
              {s ? (
                <Badge tone="success">
                  <Check className="mr-1 inline size-3.5" aria-hidden />
                  {s.onBehalf ? "Sent (marked by office)" : "Sent to dealer"}
                </Badge>
              ) : canChange ? (
                <Button
                  size="sm"
                  disabled={!anyReceived || busy !== null}
                  loading={busy === d.id}
                  title={anyReceived ? undefined : "Mark a dispatch received first"}
                  onClick={async () => {
                    setBusy(d.id);
                    setError(null);
                    try {
                      await markSentToDealer(d.id);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Couldn't save.");
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  Sent to dealer
                </Button>
              ) : (
                <span className="text-label text-ink-subtle">Not sent yet</span>
              )}
            </li>
          );
        })}
      </ul>
      {!anyReceived && canChange ? <p className="mt-1.5 text-caption text-ink-subtle">Mark a dispatch received first.</p> : null}
      {error ? <p className="mt-1.5 text-label text-danger">{error}</p> : null}
    </Section>
  );
}
