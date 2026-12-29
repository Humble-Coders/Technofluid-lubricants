import { Plus, Store, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, Button, EmptyState, ErrorState, LoadingState, Page, PageHeader, SearchInput, StatTile, StatTiles, Table, TableFooter, Tabs, Td, Th, Tr } from "@/components/ui";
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
  const pendingCount = (list: { status: string }[]) => list.filter((x) => x.status === "pending").length;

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
        toolbar={<SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Name, mobile, email or PIN code" aria-label="Search" />}
      />

      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        options={[
          ["distributors", "Distributors", pendingCount(dists) || undefined],
          ["dealers", "Dealers", pendingCount(dlrs) || undefined],
          ["salespeople", "Salespeople"],
        ]}
      />

      <StatTiles>
        {tab !== "salespeople" ? (
          <StatTile label="Waiting for approval" value={count("pending")} tone={count("pending") > 0 ? "warning" : undefined} active={show === "pending"} onClick={() => setShow(show === "pending" ? "all" : "pending")} loading={current.status === "loading"} />
        ) : null}
        <StatTile label="Active" value={count("active")} active={show === "active"} onClick={() => setShow(show === "active" ? "all" : "active")} loading={current.status === "loading"} />
        <StatTile label="Switched off" value={count("off")} active={show === "off"} onClick={() => setShow(show === "off" ? "all" : "off")} loading={current.status === "loading"} />
        <StatTile label="All" value={count("all")} active={show === "all"} onClick={() => setShow("all")} loading={current.status === "loading"} />
      </StatTiles>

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
