import { Award, Plus, Store, UserRound, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, Banner, Button, EmptyState, ErrorState, LoadingState, Page, PageHeader, SearchInput, Segmented, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { useDealers, useDistributors, useSalespeople } from "@/hooks/useWebsiteAccounts";
import type { Salesperson, WebsiteDealer, WebsiteDistributor } from "@/services/websiteAccountService";
import type { LoadState } from "@/hooks/useProducts";
import { DealerDialog, DistributorDialog, SalespersonDialog } from "./AccountDialogs";
import { ListButtons } from "@/components/ListButtons";
import { AccountStatusBadge } from "./parts";
import { AccountsChart } from "./AccountsChart";
import { PointsRanking } from "./PointsRanking";
import { usePointBalances } from "@/hooks/useOrders";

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
  // The fourth list: distributors ranked by points (Sharnya, 30 Dec 2026).
  const list: Tab | "points" = params.get("tab") === "points" ? "points" : tab;
  const points = usePointBalances();
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  // null = closed; id "new" = adding; otherwise the account being changed (any kind: the chart
  // opens a dealer from the Salespeople tab, for example).
  const [open, setOpenTarget] = useState<{ kind: Tab; id: string } | null>(null);
  const setOpen = (id: string | null) => setOpenTarget(id ? { kind: tab, id } : null);
  // Distributors and salespeople show who is under whom; dealers are a plain list.
  const view = tab === "dealers" ? "list" : "chart";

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
          list === "points" ? undefined : (
            <Button variant="primary" icon={<Plus />} onClick={() => setOpen("new")}>
              Add {noun}
            </Button>
          )
        }
      />

      {/* Which list: three large buttons. How to narrow it: one small row under them. */}
      <ListButtons<Tab | "points">
        label="Accounts"
        value={list}
        onChange={(k) => {
          if (k !== "points") return setTab(k);
          setOpen(null);
          setParams({ tab: "points" }, { replace: true });
        }}
        options={[
          { key: "distributors", label: "Distributors", icon: <Store />, detail: `${dists.length} distributor${dists.length === 1 ? "" : "s"}`, alert: { count: dists.filter((d) => d.status === "pending").length, label: "waiting" } },
          { key: "dealers", label: "Dealers", icon: <Users />, detail: `${dlrs.length} dealer${dlrs.length === 1 ? "" : "s"}`, alert: { count: dlrs.filter((d) => d.status === "pending").length, label: "waiting" } },
          { key: "salespeople", label: "Salespeople", icon: <UserRound />, detail: `${sps.length} ${sps.length === 1 ? "salesperson" : "salespeople"}` },
          { key: "points", label: "Points", icon: <Award />, detail: "Ranking" },
        ]}
      />

      {list === "points" ? (
        <div className="mt-6">
          <PointsRanking distributors={dists} points={points} onOpen={(id) => setOpenTarget({ kind: "distributors", id })} />
        </div>
      ) : null}

      {list === "points" ? null : (
      <>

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

      {view === "chart" ? (
        distributors.status === "loading" || dealers.status === "loading" || salespeople.status === "loading" ? (
          <LoadingState />
        ) : (
          <AccountsChart top={tab === "salespeople" ? "salespeople" : "distributors"} salespeople={sps} distributors={dists} dealers={dlrs} words={words}
            keep={(a) => show === "all" || stateOf(a) === show}
            showGroups={show === "all"}
            onOpen={(t) => setOpenTarget(t)}
          />
        )
      ) : current.status === "loading" ? (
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
      </>
      )}

      {open && open.id !== "new" && ![...dists, ...dlrs, ...sps].some((x) => x.id === open.id) ? null : open?.kind === "distributors" ? (
        <DistributorDialog key={open.id} distributor={open.id === "new" ? null : dists.find((d) => d.id === open.id) ?? null} all={dists} addedBy={addedBy} onClose={() => setOpen(null)} />
      ) : open?.kind === "dealers" ? (
        <DealerDialog key={open.id} dealer={open.id === "new" ? null : dlrs.find((d) => d.id === open.id) ?? null} distributors={dists} addedBy={addedBy} onClose={() => setOpen(null)} />
      ) : open?.kind === "salespeople" ? (
        <SalespersonDialog key={open.id} person={open.id === "new" ? null : sps.find((x) => x.id === open.id) ?? null} distributorCount={dists.filter((d) => d.createdBy === open.id).length} onClose={() => setOpen(null)} />
      ) : null}
    </Page>
  );
}
