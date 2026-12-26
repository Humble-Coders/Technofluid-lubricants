import { urgencyLabel } from "@/lib/urgency";
import type { DealerOrderLine } from "@/types/dealerOrder";

const URGENCY_STYLE: Record<string, string> = {
  very_urgent: "bg-danger/10 text-danger",
  urgent: "bg-warning/15 text-warning",
  regular: "bg-textSecondary/10 text-textSecondary",
};

/** The products on a dealer list, with how soon each is needed. */
export function DealerOrderLines({ lines }: { lines: DealerOrderLine[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {lines.map((l) => (
          <tr key={l.sku} className="border-b border-border last:border-0">
            <td className="py-1.5 pr-3">
              <p className="text-textPrimary">{l.name}</p>
              <p className="text-xs text-textSecondary">{l.packLabel}</p>
            </td>
            <td className="py-1.5 pr-3 text-right text-textPrimary">
              {l.packs} {l.packs === 1 ? "pack" : "packs"}
            </td>
            <td className="py-1.5 text-right">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${URGENCY_STYLE[l.urgency] ?? URGENCY_STYLE.regular}`}>{urgencyLabel(l.urgency)}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
