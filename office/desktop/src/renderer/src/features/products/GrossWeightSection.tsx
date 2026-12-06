import clsx from "clsx";
import { TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { formatGrams, formatKg, type GrossWeight } from "@technofluid/core";
import { useStaff } from "@/features/auth/session";
import { canOpen } from "@/lib/access";

const SOURCE_NOTE = { app: null, sheet: "Sheet1", missing: "not known yet" } as const;

/**
 * Products → a product → Gross weight (one pack), with how it was worked out (client, 6 Dec
 * 2026): the oil or grease, then each packing part × its empty weight. A weight not known yet
 * counts as 0 and says so; it updates as soon as it's filled in (To fill in → For gross weight).
 */
export function GrossWeightSection({ weight: g }: { weight: GrossWeight }) {
  const { role } = useStaff();
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-label font-semibold text-ink">Gross weight (one pack)</h3>
        <span className={clsx("num text-title font-semibold", g.warnings.length ? "text-warning" : "text-ink")}>{formatKg(g.grossGrams)}</span>
      </div>
      <table className="w-full text-label">
        <tbody>
          <tr className="border-b border-line-row">
            <td className="py-1.5 text-ink">
              {g.noDensity ? "Oil" : "Net"}
              <span className="ml-1.5 text-ink-muted">{g.netText}</span>
            </td>
            <td className={clsx("num py-1.5 text-right whitespace-nowrap", g.noDensity ? "text-warning" : "text-ink")}>{formatKg(g.netGrams)}</td>
          </tr>
          {g.lines.map((l) => (
            <tr key={l.key} className="border-b border-line-row">
              <td className="py-1.5 text-ink">
                {l.count} × {l.label}
                <span className={clsx("ml-1.5", l.source === "missing" ? "text-warning" : "text-ink-muted")}>
                  {l.count > 1 ? `${l.count} × ` : ""}
                  {formatGrams(l.eachGrams)}
                  {SOURCE_NOTE[l.source] ? ` (${SOURCE_NOTE[l.source]})` : ""}
                </span>
              </td>
              <td className={clsx("num py-1.5 text-right whitespace-nowrap", l.source === "missing" ? "text-warning" : "text-ink")}>{formatKg(l.totalGrams)}</td>
            </tr>
          ))}
          <tr>
            <td className="pt-1.5 font-medium text-ink">Gross weight</td>
            <td className="num pt-1.5 text-right font-semibold whitespace-nowrap text-ink">{formatKg(g.grossGrams)}</td>
          </tr>
        </tbody>
      </table>
      {g.warnings.length ? (
        <div className="mt-2 space-y-1">
          {g.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-label text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {w}
            </p>
          ))}
          {canOpen(role, "/to-fill") ? (
            <Link to="/to-fill?section=weight" className="text-label font-medium text-accent hover:underline">
              Fill in what's missing (To fill in → For gross weight)
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
