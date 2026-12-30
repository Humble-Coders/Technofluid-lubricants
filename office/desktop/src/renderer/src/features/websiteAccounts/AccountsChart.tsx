import clsx from "clsx";
import { ChevronDown, Store, UserRound } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Badge, EmptyState } from "@/components/ui";
import type { Salesperson, WebsiteDealer, WebsiteDistributor } from "@/services/websiteAccountService";
import { usePointBalances } from "@/hooks/useOrders";
import { AccountStatusBadge } from "./parts";

export type OpenTarget = { kind: "distributors" | "dealers" | "salespeople"; id: string };

/**
 * Who is under whom, as a full-width tree table (Sharnya, 30 Dec 2026, like Aromex's inventory
 * browse): salesperson → distributor → dealer, or distributor → dealer, each level indented a
 * little and joined by short tree lines, then the details in their own columns. Starts folded.
 * A row opens that account; the arrow opens or folds its branch.
 */

type Kind = "sp" | "dist" | "dealer" | "group" | "none";

interface Node {
  key: string;
  kind: Kind;
  title: string;
  mobile?: string;
  email?: string;
  detail?: string;
  under?: string;
  status?: ReactNode;
  open?: OpenTarget;
  children: Node[];
}

interface Row {
  node: Node;
  depth: number;
  /** For each level above this row's parent: does a line pass straight down through this row? */
  through: boolean[];
  last: boolean;
  expanded: boolean;
  topIndex: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function AccountsChart({
  top,
  salespeople,
  distributors,
  dealers,
  words,
  keep,
  showGroups,
  onOpen,
}: {
  top: "salespeople" | "distributors";
  salespeople: Salesperson[];
  distributors: WebsiteDistributor[];
  dealers: WebsiteDealer[];
  words: string[];
  /** The status filter on the top level (All / Waiting / Active / Switched off). */
  keep: (a: WebsiteDistributor | Salesperson) => boolean;
  /** Only "All" shows the groups that aren't an account (no salesperson, distributor gone). */
  showGroups: boolean;
  onOpen: (t: OpenTarget) => void;
}) {
  // Everything starts folded (Sharnya, 30 Dec 2026): only the top level shows until opened.
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  // Points for patience (30 Dec 2026), and how often they pick Very urgent.
  const points = usePointBalances();
  const pointsText = (id: string) => {
    const b = points.get(id);
    if (!b) return "";
    const total = b.packs.very_urgent + b.packs.urgent + b.packs.regular;
    return `${b.points} pts${total ? ` · ${Math.round((b.packs.very_urgent / total) * 100)}% very urgent` : ""}`;
  };
  const searching = words.length > 0;

  const hit = (text: string) => !searching || words.every((w) => text.toLowerCase().includes(w));
  const textOf = (a: { name: string; phone: string; email: string; pincode?: string }) => `${a.name} ${a.phone} ${a.email} ${a.pincode ?? ""}`;
  const dealersOf = (distId: string) => dealers.filter((d) => d.distributorId === distId);

  const dealerNode = (d: WebsiteDealer): Node => ({
    key: `dealer:${d.id}`,
    kind: "dealer",
    title: d.name || "No name",
    mobile: d.phone,
    email: d.email,
    detail: d.pincode ? `PIN ${d.pincode}` : "",
    status: <AccountStatusBadge status={d.status} isActive={d.isActive} />,
    open: { kind: "dealers", id: d.id },
    children: [],
  });
  const none = (key: string, text: string): Node => ({ key, kind: "none", title: text, children: [] });

  // A distributor's branch, kept when it or any of its dealers matches the search.
  const distNode = (d: WebsiteDistributor, parentHit: boolean): Node | null => {
    const own = parentHit || hit(textOf(d));
    const all = dealersOf(d.id);
    const kids = all.filter((x) => own || hit(textOf(x)));
    if (!own && kids.length === 0) return null;
    return {
      key: `dist:${d.id}`,
      kind: "dist",
      title: d.name || "No name",
      mobile: d.phone,
      email: d.email,
      detail: d.segment ?? "",
      under: [plural(all.length, "dealer", "dealers"), pointsText(d.id)].filter(Boolean).join(" · "),
      status: <AccountStatusBadge status={d.status} isActive={d.isActive} />,
      open: { kind: "distributors", id: d.id },
      children: kids.length ? kids.map(dealerNode) : [none(`none:${d.id}`, "No dealers yet")],
    };
  };

  const roots: Node[] = [];
  if (top === "distributors") {
    for (const d of distributors.filter(keep)) {
      const n = distNode(d, false);
      if (n) roots.push(n);
    }
    const orphans = dealers.filter((x) => !distributors.some((d) => d.id === x.distributorId) && hit(textOf(x)));
    if (showGroups && orphans.length) roots.push({ key: "group:orphans", kind: "group", title: "Dealers whose distributor is gone", children: orphans.map(dealerNode) });
  } else {
    const spIds = new Set(salespeople.map((s) => s.id));
    for (const s of salespeople.filter(keep)) {
      const own = hit(textOf(s));
      const mine = distributors.filter((d) => d.createdBy === s.id);
      const kids = mine.map((d) => distNode(d, own)).filter((n): n is Node => n !== null);
      if (!own && kids.length === 0) continue;
      const dealerCount = mine.reduce((n, d) => n + dealersOf(d.id).length, 0);
      roots.push({
        key: `sp:${s.id}`,
        kind: "sp",
        title: s.name || "No name",
        mobile: s.phone,
        email: s.email,
        under: `${plural(mine.length, "distributor", "distributors")} · ${plural(dealerCount, "dealer", "dealers")}`,
        status: s.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Switched off</Badge>,
        open: { kind: "salespeople", id: s.id },
        children: kids.length ? kids : [none(`none:${s.id}`, "No distributors added yet")],
      });
    }
    const office = distributors
      .filter((d) => !spIds.has(d.createdBy))
      .map((d) => distNode(d, false))
      .filter((n): n is Node => n !== null);
    if (showGroups && office.length) roots.push({ key: "group:office", kind: "group", title: "Not added by a salesperson", under: "Office or website sign-up", children: office });
  }

  if (!roots.length) {
    return top === "distributors" ? (
      <EmptyState icon={<Store />} title={searching ? "Nothing matches" : "No distributors yet"} />
    ) : (
      <EmptyState icon={<UserRound />} title={searching ? "Nothing matches" : "No salespeople yet"} />
    );
  }

  const isOpen = (n: Node) => n.children.length > 0 && (searching || unfolded.has(n.key));
  const rows: Row[] = [];
  const walk = (n: Node, depth: number, through: boolean[], last: boolean, topIndex: number) => {
    const expanded = isOpen(n);
    rows.push({ node: n, depth, through, last, expanded, topIndex });
    if (!expanded) return;
    n.children.forEach((c, i) => walk(c, depth + 1, depth === 0 ? [] : [...through, !last], i === n.children.length - 1, topIndex));
  };
  roots.forEach((r, i) => walk(r, 0, [], i === roots.length - 1, i));

  const levels = top === "salespeople" ? ["Salesperson", "Distributor", "Dealer"] : ["Distributor", "Dealer"];
  // Short tree lines: each level is only indented 1.75rem; the name takes the rest.
  const grid = { gridTemplateColumns: `repeat(${levels.length - 1}, 1.75rem) minmax(12rem, 2fr) minmax(10rem, 1.4fr) minmax(7rem, 0.8fr) 9.75rem` };

  const foldable = (n: Node, out: string[] = []): string[] => {
    if (n.children.length && n.kind !== "none") out.push(n.key);
    n.children.forEach((c) => foldable(c, out));
    return out;
  };
  const allKeys = roots.flatMap((r) => foldable(r));
  const anyOpen = !searching && allKeys.some((k) => unfolded.has(k));
  const toggle = (key: string) =>
    setUnfolded((f) => {
      const next = new Set(f);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="w-full">
      <div className="mb-2 flex justify-end">
        {!searching ? (
          <button
            type="button"
            onClick={() => setUnfolded(anyOpen ? new Set() : new Set(allKeys))}
            className="inline-flex items-center gap-1 rounded text-label font-medium text-accent hover:text-accent-hover"
          >
            <ChevronDown className={clsx("size-4 transition-transform", anyOpen && "rotate-180")} aria-hidden />
            {anyOpen ? "Collapse all" : "Expand all"}
          </button>
        ) : null}
      </div>

      <div className="w-full overflow-x-auto">
        <div className="min-w-[40rem]" role="tree">
          {/* Headings: each sits over the name text, not over the arrow. */}
          <div className="sticky top-0 z-10 grid h-10 items-center border-b border-line bg-surface text-label font-medium text-ink-muted" style={grid}>
            <span className="truncate pl-[25px]" style={{ gridColumn: `span ${levels.length}` }}>
              {levels.join(" → ")}
            </span>
            <span className="px-3">Mobile and email</span>
            <span className="truncate px-3">Segment / PIN</span>
            <span className="px-3">Status</span>
          </div>

          {rows.map((r, i) => {
            const n = r.node;
            const nextTop = rows[i + 1]?.depth === 0;
            return (
              <div key={n.key}>
                <TreeRow row={r} levels={levels.length} grid={grid} onOpen={onOpen} onToggle={() => toggle(n.key)} canFold={!searching} />
                {nextTop ? <div className="h-2 border-b-2 border-line" aria-hidden /> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Tree lines: every level's line runs 14px in from its column's left edge, through the middle
// of that level's arrow. Lines from the top level are tinted with the accent; the rest are grey.
const LINE_X = "left-[14px]";
const lineTone = (level: number) => (level === 0 ? "border-accent/35" : "border-ink-faint/50");

function TreeRow({
  row,
  levels,
  grid,
  onOpen,
  onToggle,
  canFold,
}: {
  row: Row;
  levels: number;
  grid: CSSProperties;
  onOpen: (t: OpenTarget) => void;
  onToggle: () => void;
  canFold: boolean;
}) {
  const { node: n, depth, through, last, expanded } = row;
  const hasKids = n.children.length > 0;
  const topRow = depth === 0;
  const open = n.open;

  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={hasKids ? expanded : undefined}
      tabIndex={open ? 0 : -1}
      onClick={open ? () => onOpen(open) : undefined}
      onKeyDown={
        open
          ? (e) => {
              if (e.key === "Enter") onOpen(open);
            }
          : undefined
      }
      className={clsx(
        "group/row relative grid items-stretch text-body text-ink outline-none",
        topRow ? "h-[52px]" : "h-12",
        n.kind === "sp" || n.kind === "dist" ? (topRow ? "bg-accent-50" : "") : "",
        n.kind === "group" && "bg-surface-alt",
        open && (topRow ? "cursor-pointer hover:bg-accent-100/60 focus-visible:bg-accent-100/60" : "cursor-pointer hover:bg-surface-alt focus-visible:bg-surface-alt"),
      )}
      style={grid}
    >
      {/* The accent bar down the left of a top-level row. */}
      {topRow && n.kind !== "group" ? <span className="absolute inset-y-0 left-0 w-1 bg-accent" aria-hidden /> : null}
      {topRow && n.kind === "group" ? <span className="absolute inset-y-0 left-0 w-1 bg-line-strong" aria-hidden /> : null}

      {/* Line-only cells for the levels above this row. */}
      {Array.from({ length: depth }, (_, level) => (
        <div key={level} className="relative" aria-hidden>
          {level < depth - 1 ? (
            through[level] ? <span className={clsx("absolute inset-y-0 border-l-[1.5px]", LINE_X, lineTone(level))} /> : null
          ) : (
            <>
              {/* The elbow: down from the parent, a rounded turn, across to this row. */}
              <span className={clsx("absolute top-0 -right-[3px] h-1/2 rounded-bl-[9px] border-b-[1.5px] border-l-[1.5px]", LINE_X, lineTone(level))} />
              {!last ? <span className={clsx("absolute top-1/2 bottom-0 border-l-[1.5px]", LINE_X, lineTone(level))} /> : null}
            </>
          )}
        </div>
      ))}

      {/* This row's name, spanning the rest of the level columns. */}
      <div className="relative flex min-w-0 items-center gap-1 pr-3 pl-[7px]" style={{ gridColumn: `span ${levels - depth}` }}>
        {hasKids && expanded ? <span className={clsx("absolute top-[calc(50%+9px)] bottom-0 border-l-[1.5px]", LINE_X, lineTone(depth))} aria-hidden /> : null}
        {hasKids ? (
          <button
            type="button"
            aria-label={expanded ? "Fold" : "Unfold"}
            disabled={!canFold}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className={clsx("-m-1 flex size-[22px] shrink-0 items-center justify-center rounded p-1 hover:bg-black/5 disabled:hover:bg-transparent", topRow && n.kind !== "group" ? "text-accent" : "text-ink-muted")}
          >
            <ChevronDown className={clsx("size-3.5 transition-transform", !expanded && "-rotate-90")} aria-hidden />
          </button>
        ) : null}
        <span
          title={n.title}
          className={clsx(
            "min-w-0 shrink truncate",
            hasKids ? "pl-1" : "pl-[2px]",
            n.kind === "none" && "text-label text-ink-subtle",
            n.kind === "group" && "font-semibold text-ink-muted",
            n.kind !== "none" && n.kind !== "group" && (depth === 0 ? "font-semibold" : depth === 1 && hasKids ? "font-medium" : ""),
          )}
        >
          {n.title}
        </span>
        {n.under ? <span className="ml-2 shrink-[2] truncate text-caption text-ink-subtle">{n.under}</span> : null}
      </div>

      <div className="flex min-w-0 flex-col justify-center px-3 leading-tight">
        {n.mobile ? <span className="num truncate">{n.mobile}</span> : null}
        {n.email ? (
          <span title={n.email} className="truncate text-caption text-ink-muted">
            {n.email}
          </span>
        ) : null}
      </div>
      <Cell className="text-ink-muted">{n.detail}</Cell>
      <div className="flex items-center px-3">{n.status}</div>
    </div>
  );
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center px-3">
      <span title={typeof children === "string" ? children : undefined} className={clsx("truncate", className)}>
        {children}
      </span>
    </div>
  );
}
