import clsx from "clsx";
import { Plus, Store, UserRound, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, Banner, Button, EmptyState, ErrorState, LoadingState, Page, PageHeader, SearchInput, Segmented, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { useDealers, useDistributors, useSalespeople } from "@/hooks/useWebsiteAccounts";
import type { Salesperson, WebsiteDealer, WebsiteDistributor } from "@/services/websiteAccountService";
import type { LoadState } from "@/hooks/useProducts";
import { DealerDialog, DistributorDialog, SalespersonDialog } from "./AccountDialogs";
import { AccountStatusBadge } from "./parts";

type Tab = "distributors" | "dealers" | "salespeople";
type Show = "all" | "pending" | "active" | "off";

const showOf = (a: { status: "pending" | "approved"; isActive: boolean }): Exclude<Show, "all"> =>
  a.status === "pending" ? "pending" : a.isActive ? "active" : "off";

const matches = (words: string[], text: string) => {
  const t = text.toLowerCase();
  return words.every((w) => t.includes(w));
};

/**
 * Distributors, dealers and salespeople — the website's accounts (Sharnya, 29 Dec 2026: the
 * website's Admin side moves into the office app). Admin only. Add, change, approve (sets the
 * password, sent on WhatsApp), switch a login off or on, remove.
 */
export function WebsiteAccountsScreen() {
  const distributors = useDistributors();
  const dealers = useDealers();
  const salespeople = useSalespeople();
  const [params, setParams] = useSearchParams();
  const tab = (["distributors", "dealers", "salespeople"].includes(params.get("tab") ?? "") ? params.get("tab") : "distributors") as Tab;
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  // null = closed; "new" = adding; otherwise the id being changed.
  const [open, setOpen] = useState<string | null>(null);

  const dists = useMemo(() => (distributors.status === "ready" ? distributors.data : []), [distributors]);
  const dlrs = useMemo(() => (dealers.status === "ready" ? dealers.data : []), [dealers]);
  const sps = useMemo(() => (salespeople.status === "ready" ? salespeople.data : []), [salespeople]);
  const spName = useMemo(() => new Map(sps.map((s) => [s.id, s.name])), [sps]);
  const distName = useMemo(() => new Map(dists.map((d) => [d.id, d.name])), [dists]);
  /** Who added a record: the salesperson, the distributor (a dealer), themselves (signed up) or the office. */
  const addedBy = (uid: string, selfId: string) =>
    uid === selfId ? "themselves on the website" : spName.get(uid) ? `salesperson ${spName.get(uid)}` : distName.get(uid) ? `distributor ${distName.get(uid)}` : "the office";

  const setTab = (t: Tab) => {
    setShow("all");
    setSearch("");
    setOpen(null);
    setParams({ tab: t }, { replace: true });
  };

  const current: LoadState<unknown[]> = tab === "distributors" ? distributors : tab === "dealers" ? dealers : salespeople;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const rows: (WebsiteDistributor | WebsiteDealer | Salesperson)[] = tab === "distributors" ? dists : tab === "dealers" ? dlrs : sps;
  const stateOf = (r: WebsiteDistributor | WebsiteDealer | Salesperson) => ("status" in r ? showOf(r) : r.isActive ? "active" : "off");
  const count = (s: Show) => (s === "all" ? rows.length : rows.filter((r) => stateOf(r) === s).length);
  const shown = rows.filter((r) => {
    if (show !== "all" && stateOf(r) !== show) return false;
    const extra = "distributorName" in r ? r.distributorName : "servicePincodes" in r ? r.servicePincodes.join(" ") : "";
    return matches(words, `${r.name} ${r.phone} ${r.email} ${"gstNumber" in r ? r.gstNumber : ""} ${extra}`);
  });
  // Waiting ones first, so approvals aren't missed.
  const ordered = [...shown].sort((a, b) => (stateOf(a) === "pending" ? 0 : 1) - (stateOf(b) === "pending" ? 0 : 1));

  const noun = tab === "distributors" ? "distributor" : tab === "dealers" ? "dealer" : "salesperson";

  return (
    <Page>
      <PageHeader
        title="Distributors & dealers"
        subtitle="The website's accounts: distributors, their dealers, and salespeople"
        actions={
          <Button variant="primary" icon={<Plus />} onClick={() => setOpen("new")}>
            Add {noun}
          </Button>
        }
      />

      {/* Which list: three large buttons. How to narrow it: one small row under them. */}
      <AccountTabs
        value={tab}
        onChange={setTab}
        options={[
          { key: "distributors", label: "Distributors", icon: <Store />, total: dists.length, waiting: dists.filter((d) => d.status === "pending").length },
          { key: "dealers", label: "Dealers", icon: <Users />, total: dlrs.length, waiting: dlrs.filter((d) => d.status === "pending").length },
          { key: "salespeople", label: "Salespeople", icon: <UserRound />, total: sps.length, waiting: 0 },
        ]}
      />

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Name, mobile, email or PIN code" aria-label="Search" />
        <Segmented<Show>
          value={show}
          onChange={setShow}
          options={[
            ["all", `All (${count("all")})`],
            ...(tab !== "salespeople" ? [["pending", `Waiting for approval (${count("pending")})`] as [Show, string]] : []),
            ["active", `Active (${count("active")})`],
            ["off", `Switched off (${count("off")})`],
          ]}
        />
      </div>

      {tab !== "salespeople" && count("pending") > 0 && show !== "pending" ? (
        <Banner
          tone="warning"
          className="mb-4"
          action={
            <Button size="sm" onClick={() => setShow("pending")}>
              Show them
            </Button>
          }
        >
          {count("pending")} {count("pending") === 1 ? noun : tab} waiting for your approval.
        </Banner>
      ) : null}

      {current.status === "loading" ? (
        <LoadingState />
      ) : current.status === "error" ? (
        <ErrorState>{current.message}</ErrorState>
      ) : ordered.length === 0 ? (
        <EmptyState icon={tab === "salespeople" ? <Users /> : <Store />} title={rows.length ? `No ${noun} matches` : `No ${tab} yet`}>
          {rows.length ? "Try other words or another filter." : `Add one with Add ${noun}.`}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Mobile</Th>
                <Th>Email (login ID)</Th>
                {tab === "distributors" ? <Th>Products</Th> : null}
                {tab === "distributors" ? <Th align="right">PIN codes</Th> : null}
                {tab === "dealers" ? <Th>Distributor</Th> : null}
                {tab === "salespeople" ? <Th align="right">Distributors added</Th> : null}
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((r) => (
                <Tr key={r.id} onOpen={() => setOpen(r.id)}>
                  <Td className="font-medium">{r.name || "No name"}</Td>
                  <Td className="num whitespace-nowrap">{r.phone || "—"}</Td>
                  <Td className="selectable">{r.email || "—"}</Td>
                  {"servicePincodes" in r ? <Td>{r.segment ?? <span className="text-ink-subtle">Not set</span>}</Td> : null}
                  {"servicePincodes" in r ? <Td num>{r.servicePincodes.length || "—"}</Td> : null}
                  {"distributorName" in r ? <Td>{r.distributorName}</Td> : null}
                  {tab === "salespeople" ? <Td num>{dists.filter((d) => d.createdBy === r.id).length}</Td> : null}
                  <Td>{"status" in r ? <AccountStatusBadge status={r.status} isActive={r.isActive} /> : r.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Switched off</Badge>}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <TableFooter shown={ordered.length} total={rows.length} noun={rows.length === 1 ? noun : tab === "salespeople" ? "salespeople" : tab} />
        </>
      )}

      {open && open !== "new" && !rows.some((r) => r.id === open) ? null : open && tab === "distributors" ? (
        <DistributorDialog key={open} distributor={open === "new" ? null : dists.find((d) => d.id === open) ?? null} all={dists} addedBy={addedBy} onClose={() => setOpen(null)} />
      ) : open && tab === "dealers" ? (
        <DealerDialog key={open} dealer={open === "new" ? null : dlrs.find((d) => d.id === open) ?? null} distributors={dists} addedBy={addedBy} onClose={() => setOpen(null)} />
      ) : open && tab === "salespeople" ? (
        <SalespersonDialog key={open} person={open === "new" ? null : sps.find((s) => s.id === open) ?? null} distributorCount={dists.filter((d) => d.createdBy === open).length} onClose={() => setOpen(null)} />
      ) : null}
    </Page>
  );
}

/**
 * The three lists as large buttons: icon, name, how many, and how many wait for approval.
 * The selected one is filled, so it's always clear which list is shown. ← / → move between them.
 */
function AccountTabs({
  value,
  onChange,
  options,
}: {
  value: Tab;
  onChange: (t: Tab) => void;
  options: { key: Tab; label: string; icon: ReactNode; total: number; waiting: number }[];
}) {
  const move = (step: number) => {
    const i = options.findIndex((o) => o.key === value);
    const next = options[(i + step + options.length) % options.length];
    if (next) onChange(next.key);
  };
  return (
    <div
      role="tablist"
      aria-label="Accounts"
      className="grid grid-cols-3 gap-3"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
      }}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.key)}
            className={clsx(
              "flex items-center gap-3 rounded-sheet border px-4 py-3 text-left transition-colors",
              on ? "border-accent bg-accent text-white shadow-control" : "border-line bg-surface text-ink hover:border-line-strong hover:bg-hover",
            )}
          >
            <span className={clsx("flex size-9 shrink-0 items-center justify-center rounded-control [&_svg]:size-5", on ? "bg-white/15" : "bg-surface-alt text-ink-muted")}>{o.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-title font-semibold">{o.label}</span>
              <span className={clsx("block text-label", on ? "text-white/80" : "text-ink-muted")}>
                {o.total} {o.total === 1 ? o.label.toLowerCase().replace(/people$/, "person").replace(/s$/, "") : o.label.toLowerCase()}
              </span>
            </span>
            {o.waiting > 0 ? (
              <span className={clsx("num shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold", on ? "bg-white text-accent" : "bg-warning-soft text-warning")} title={`${o.waiting} waiting for approval`}>
                {o.waiting} waiting
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
