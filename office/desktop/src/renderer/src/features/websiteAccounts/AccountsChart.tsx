import clsx from "clsx";
import { Store, UserRound, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, EmptyState } from "@/components/ui";
import type { Salesperson, WebsiteDealer, WebsiteDistributor } from "@/services/websiteAccountService";
import { AccountStatusBadge } from "./parts";

export type OpenTarget = { kind: "distributors" | "dealers" | "salespeople"; id: string };

/**
 * Who is under whom, as a chart (Sharnya, 29 Dec 2026): salesperson → the distributors they
 * added → each distributor's dealers; or distributor → dealers. Every box opens that account.
 */
export function AccountsChart({
  top,
  salespeople,
  distributors,
  dealers,
  words,
  onOpen,
}: {
  top: "salespeople" | "distributors";
  salespeople: Salesperson[];
  distributors: WebsiteDistributor[];
  dealers: WebsiteDealer[];
  words: string[];
  onOpen: (t: OpenTarget) => void;
}) {
  const hit = (text: string) => words.length === 0 || words.every((w) => text.toLowerCase().includes(w));
  const textOf = (a: { name: string; phone: string; email: string }) => `${a.name} ${a.phone} ${a.email}`;
  const dealersOf = (distId: string) => dealers.filter((d) => d.distributorId === distId);

  // A distributor's branch, kept when it or any of its dealers matches the search.
  const distBranch = (d: WebsiteDistributor, parentHit: boolean) => {
    const own = parentHit || hit(textOf(d));
    const kids = dealersOf(d.id).filter((x) => own || hit(textOf(x)));
    if (!own && kids.length === 0) return null;
    return (
      <Branch key={d.id} node={<DistributorBox d={d} dealerCount={dealersOf(d.id).length} onOpen={onOpen} />}>
        {kids.length ? kids.map((x) => <Branch key={x.id} node={<DealerBox d={x} onOpen={onOpen} />} />) : <NoneUnder text="No dealers yet" />}
      </Branch>
    );
  };

  if (top === "distributors") {
    const branches = distributors.map((d) => distBranch(d, false)).filter(Boolean);
    const orphans = dealers.filter((x) => !distributors.some((d) => d.id === x.distributorId) && hit(textOf(x)));
    if (!branches.length && !orphans.length) return <EmptyState icon={<Store />} title={words.length ? "Nothing matches" : "No distributors yet"} />;
    return (
      <div className="space-y-3">
        {branches}
        {orphans.length ? (
          <Branch node={<GroupBox label="Dealers whose distributor is gone" />}>{orphans.map((x) => <Branch key={x.id} node={<DealerBox d={x} onOpen={onOpen} />} />)}</Branch>
        ) : null}
      </div>
    );
  }

  const spIds = new Set(salespeople.map((s) => s.id));
  const branches = salespeople
    .map((s) => {
      const own = hit(textOf(s));
      const mine = distributors.filter((d) => d.createdBy === s.id);
      const kids = mine.map((d) => distBranch(d, own)).filter(Boolean);
      if (!own && kids.length === 0) return null;
      const dealerCount = mine.reduce((n, d) => n + dealersOf(d.id).length, 0);
      return (
        <Branch key={s.id} node={<SalespersonBox s={s} distributorCount={mine.length} dealerCount={dealerCount} onOpen={onOpen} />}>
          {kids.length ? kids : <NoneUnder text="No distributors added yet" />}
        </Branch>
      );
    })
    .filter(Boolean);
  const office = distributors.filter((d) => !spIds.has(d.createdBy));
  const officeKids = office.map((d) => distBranch(d, false)).filter(Boolean);
  if (!branches.length && !officeKids.length) return <EmptyState icon={<UserRound />} title={words.length ? "Nothing matches" : "No salespeople yet"} />;
  return (
    <div className="space-y-3">
      {branches}
      {officeKids.length ? <Branch node={<GroupBox label="Not added by a salesperson" detail="Added by the office, or signed up on the website" />}>{officeKids}</Branch> : null}
    </div>
  );
}

/** A box and, under it, its children joined by lines. */
function Branch({ node, children }: { node: ReactNode; children?: ReactNode }) {
  return (
    <div>
      {node}
      {children ? (
        <ul className="ml-5">
          {(Array.isArray(children) ? children : [children]).map((c, i) => (
            // A line down the left (stopping at the last box) and a short line across to each box.
            <li
              key={i}
              className="relative pt-2 pl-6 before:absolute before:top-[1.75rem] before:left-0 before:h-0.5 before:w-5 before:bg-line after:absolute after:top-0 after:left-0 after:h-full after:w-0.5 after:bg-line last:after:h-[1.85rem]"
            >
              {c}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Box({ icon, tone, title, lines, status, onClick }: { icon: ReactNode; tone: "sp" | "dist" | "dealer" | "group"; title: string; lines: ReactNode[]; status?: ReactNode; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={clsx(
        "flex w-[26rem] max-w-full items-center gap-3 rounded-sheet border px-3 py-2 text-left",
        tone === "sp" && "border-accent bg-accent-50",
        tone === "dist" && "border-line-strong bg-surface",
        tone === "dealer" && "border-line bg-surface",
        tone === "group" && "border-dashed border-line bg-transparent",
        onClick && "transition-colors hover:border-accent hover:bg-hover",
      )}
    >
      <span className={clsx("flex size-8 shrink-0 items-center justify-center rounded-full [&_svg]:size-4", tone === "sp" ? "bg-accent text-white" : "bg-hover text-ink-muted")}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{title}</span>
        <span className="block truncate text-caption text-ink-muted">{lines.filter(Boolean).map((l, i) => (i ? <span key={i}> · {l}</span> : <span key={i}>{l}</span>))}</span>
      </span>
      {status ? <span className="shrink-0">{status}</span> : null}
    </Tag>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function SalespersonBox({ s, distributorCount, dealerCount, onOpen }: { s: Salesperson; distributorCount: number; dealerCount: number; onOpen: (t: OpenTarget) => void }) {
  return (
    <Box
      icon={<UserRound />}
      tone="sp"
      title={s.name || "No name"}
      lines={["Salesperson", plural(distributorCount, "distributor", "distributors"), plural(dealerCount, "dealer", "dealers"), s.phone]}
      status={s.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Switched off</Badge>}
      onClick={() => onOpen({ kind: "salespeople", id: s.id })}
    />
  );
}

function DistributorBox({ d, dealerCount, onOpen }: { d: WebsiteDistributor; dealerCount: number; onOpen: (t: OpenTarget) => void }) {
  return (
    <Box
      icon={<Store />}
      tone="dist"
      title={d.name || "No name"}
      lines={["Distributor", plural(dealerCount, "dealer", "dealers"), d.segment ?? "", d.phone]}
      status={<AccountStatusBadge status={d.status} isActive={d.isActive} />}
      onClick={() => onOpen({ kind: "distributors", id: d.id })}
    />
  );
}

function DealerBox({ d, onOpen }: { d: WebsiteDealer; onOpen: (t: OpenTarget) => void }) {
  return <Box icon={<Users />} tone="dealer" title={d.name || "No name"} lines={["Dealer", d.phone, d.pincode]} status={<AccountStatusBadge status={d.status} isActive={d.isActive} />} onClick={() => onOpen({ kind: "dealers", id: d.id })} />;
}

function GroupBox({ label, detail }: { label: string; detail?: string }) {
  return <Box icon={<Users />} tone="group" title={label} lines={[detail ?? ""]} />;
}

function NoneUnder({ text }: { text: string }) {
  return <p className="py-1 text-label text-ink-subtle">{text}</p>;
}
