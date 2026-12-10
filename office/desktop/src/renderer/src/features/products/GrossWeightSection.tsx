import clsx from "clsx";
import { Scale, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { formatGrams, formatKg, type GrossWeight } from "@technofluid/core";
import { Badge } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { canOpen } from "@/lib/access";

/**
 * Products → a product → Gross weight (one pack), with how it was worked out (client, 6 Dec
 * 2026): the oil or grease, then each packing part × its empty weight. A weight not known yet
 * counts as 0 and says so; it updates as soon as it's filled in (To fill in → For gross weight).
 * Grease packs (not drums) are sold by gross weight, so there the pack size is the answer and the
 * working shows what's inside it (Gaurav, 8 Dec).
 * Shown as a highlighted card: the gross weight big on top, the working underneath.
 */
export function GrossWeightSection({ weight: g }: { weight: GrossWeight }) {
  const { role } = useStaff();
  const partial = g.warnings.length > 0;
  const net = g.grossIsPackSize ? "Grease inside" : g.noDensity ? "Oil" : "Contents";
  const listed = g.netGrams + g.packingGrams;
  const fillIn = partial || g.notes.length > 0;
  return (
    <section className="rounded-sheet border border-accent/30 bg-accent-50 p-4">
      {/* The answer first. */}
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
          <Scale className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-label font-semibold text-accent">Gross weight of one pack</p>
          <p className="num text-stat font-semibold text-ink">{formatKg(g.grossGrams)}</p>
          <p className="num mt-0.5 text-label text-ink-muted">
            {g.grossIsPackSize
              ? "The pack size: grease packs are sold by gross weight"
              : `${net} ${formatKg(g.netGrams)} + packing ${formatKg(g.packingGrams)}`}
          </p>
        </div>
        {partial ? (
          <Badge tone="warning" title="Something in the working is 0 for now">
            Not complete yet
          </Badge>
        ) : (
          <Badge tone="success">Complete</Badge>
        )}
      </div>

      {/* How it's worked out. */}
      <div className="mt-4 overflow-hidden rounded-control border border-line bg-surface">
        <Row
          label={net}
          detail={g.netText}
          value={formatKg(g.netGrams)}
          warn={g.noDensity}
        />
        {g.lines.length ? <p className="border-t border-line-row bg-surface-alt px-3 py-1 text-caption font-medium text-ink-muted">Packing</p> : null}
        {g.lines.map((l) => (
          <Row
            key={l.key}
            label={`${l.count} × ${l.label}`}
            detail={`${formatGrams(l.eachGrams)}${l.count > 1 ? " each" : ""}${l.source === "sheet" ? ` · from ${l.from}` : l.source === "missing" ? " · not known yet, counted as 0" : ""}`}
            value={formatKg(l.totalGrams)}
            warn={l.source === "missing"}
          />
        ))}
        <div className="flex items-center justify-between gap-3 border-t-2 border-line bg-surface-alt px-3 py-2">
          <span className="text-body font-semibold text-ink">{g.grossIsPackSize ? "Gross weight (pack size)" : "Gross weight"}</span>
          <span className="num text-title font-semibold whitespace-nowrap text-ink">{formatKg(g.grossGrams)}</span>
        </div>
      </div>
      {g.grossIsPackSize && Math.round(listed) !== g.grossGrams ? (
        <p className="num mt-2 text-label text-ink-muted">
          Grease {formatKg(g.netGrams)} + packing {formatKg(g.packingGrams)} = {formatKg(listed)}, {formatKg(Math.abs(g.grossGrams - listed))}{" "}
          {listed < g.grossGrams ? "less" : "more"} than the pack size.
        </p>
      ) : null}

      {fillIn ? (
        <div className="mt-3 space-y-1">
          {g.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-label text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {w}
            </p>
          ))}
          {g.notes.map((n) => (
            <p key={n} className="text-label text-ink-muted">
              {n} The gross weight doesn't change.
            </p>
          ))}
          {canOpen(role, "/to-fill") ? (
            <Link to="/to-fill?section=weight" className="inline-block pt-1 text-label font-medium text-accent hover:underline">
              Fill in what's missing →
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Row({ label, detail, value, warn }: { label: string; detail: string; value: string; warn: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-row px-3 py-2 first:border-t-0">
      <div className="min-w-0">
        <p className="text-body text-ink">{label}</p>
        <p className={clsx("text-caption", warn ? "text-warning" : "text-ink-subtle")}>{detail}</p>
      </div>
      <span className={clsx("num shrink-0 text-body font-medium whitespace-nowrap", warn ? "text-warning" : "text-ink")}>{value}</span>
    </div>
  );
}
