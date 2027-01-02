import clsx from "clsx";
import { Plus, ReceiptIndianRupee, Hash, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { formatINR } from "@technofluid/core";
import { Banner, Button, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, StatTile, StatTiles, Table, TableFooter, Td, Th, Tr, Badge } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useDateRange } from "@/components/DateRangeFilter";
import { useCompany, useSales, useSalesPaid } from "@/hooks/useSales";
import { BooksStatus, PaidBadge } from "./saleBadges";

type PaidFilter = "all" | "UNPAID" | "PART_PAID" | "PAID" | "CANCELLED";


/**
 * Sales & invoices (Admin, Accounts): every invoice in a date range with what's been
 * paid on it (worked out from our records) and its state in the books. New sale opens
 * the billing screen; a row opens the invoice.
 */
export function SalesScreen() {
  const { role } = useStaff();
  const navigate = useNavigate();
  const company = useCompany();
  const dates = useDateRange("month", { order: true });
  const { from, to } = dates;
  const sales = useSales(from, to);
  const rows = useMemo(() => (sales.status === "ready" ? sales.data : []), [sales]);
  const paid = useSalesPaid(rows);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PaidFilter>("all");

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((s) => {
      const p = paid.get(s.id);
      if (filter !== "all" && p?.state !== filter) return false;
      const text = `${s.invoiceNo} ${s.customer.name} ${s.customer.buyer?.name ?? ""} ${s.customer.buyer?.phone ?? ""} ${s.customer.gstin ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [rows, paid, search, filter]);
  // The list comes newest first; oldest first is the same list turned round.
  const ordered = useMemo(() => (dates.order === "new" ? shown : [...shown].reverse()), [shown, dates.order]);

  const live = rows.filter((s) => s.status === "ACTIVE");
  const billed = live.reduce((sum, s) => sum + s.totals.grandTotalPaise, 0);
  const due = live.reduce((sum, s) => sum + (paid.get(s.id)?.duePaise ?? 0), 0);
  const noCompany = company.status === "ready" && !company.data;

  return (
    <Page>
      <PageHeader
        title="Sales & invoices"
        actions={
          <>
            <Button icon={<Hash />} onClick={() => navigate("/sales/numbers")}>
              Invoice numbers
            </Button>
            <Button icon={<Wrench />} onClick={() => navigate("/sales/services")}>
              Services
            </Button>
            <Button variant="primary" icon={<Plus />} onClick={() => navigate("/sales/new")} disabled={noCompany}>
              New sale
            </Button>
          </>
        }
        toolbar={
          <>
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Invoice no., customer or GSTIN" aria-label="Search" />
            {dates.controls}
            <FilterSelect
              label="Show"
              value={filter}
              onChange={(v) => setFilter(v as PaidFilter)}
              options={[
                ["all", "All invoices"],
                ["UNPAID", "Unpaid"],
                ["PART_PAID", "Part paid"],
                ["PAID", "Paid"],
                ["CANCELLED", "Cancelled"],
              ]}
            />
          </>
        }
      />

      {noCompany ? (
        <Banner tone="warning" className="mb-6">
          The company details printed on invoices (legal name, GSTIN, address) aren't set up yet.{" "}
          {role === "admin" ? (
            <Link to="/settings" className="font-medium underline">
              Fill them in under Settings
            </Link>
          ) : (
            "Ask an Admin to fill them in under Settings"
          )}{" "}
          before billing.
        </Banner>
      ) : null}

      <StatTiles>
        <StatTile label="Invoices" value={live.length.toLocaleString("en-IN")} loading={sales.status === "loading"} />
        <StatTile label="Billed" value={formatINR(billed)} loading={sales.status === "loading"} />
        <StatTile label="Still due on these" value={formatINR(due)} loading={sales.status === "loading"} tone={due > 0 ? "warning" : undefined} />
      </StatTiles>

      {sales.status === "loading" ? (
        <LoadingState />
      ) : sales.status === "error" ? (
        <ErrorState>{sales.message}</ErrorState>
      ) : shown.length === 0 ? (
        <EmptyState icon={<ReceiptIndianRupee />} title={rows.length ? "No invoice matches" : "No invoices in these dates"}>
          {rows.length ? "Try other words or another filter." : "Bill a customer with New sale."}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Invoice</Th>
                <Th>Date</Th>
                <Th>Customer</Th>
                <Th align="right">Total</Th>
                <Th>Paid</Th>
                <Th>Books</Th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((s) => {
                const p = paid.get(s.id);
                const cancelled = s.status === "CANCELLED";
                return (
                  <Tr key={s.id} onOpen={() => navigate(`/sales/${s.id}`)}>
                    <Td muted={cancelled} className="num font-medium whitespace-nowrap">
                      <span className={clsx(cancelled && "line-through")}>{s.invoiceNo}</span>
                      {s.replaces ? (
                        <Badge tone="info" className="ml-1.5" title={`Changed from ${s.replaces.invoiceNo}`}>
                          Edited
                        </Badge>
                      ) : cancelled && s.cancel?.replacedBy ? (
                        <span className="ml-1.5 text-caption font-normal text-ink-subtle">→ {s.cancel.replacedBy.invoiceNo}</span>
                      ) : null}
                    </Td>
                    <Td muted={cancelled} className="num whitespace-nowrap">
                      {s.invoiceDate}
                    </Td>
                    <Td muted={cancelled}>{s.customer.buyer?.name ? `${s.customer.buyer.name} (walk-in)` : s.customer.name}</Td>
                    <Td muted={cancelled} num>
                      {formatINR(s.totals.grandTotalPaise)}
                    </Td>
                    <Td>{p ? <PaidBadge paid={p} stacked /> : null}</Td>
                    <Td>
                      <BooksStatus sale={s} />
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          <TableFooter shown={shown.length} total={rows.length} noun={rows.length === 1 ? "invoice" : "invoices"} />
        </>
      )}
    </Page>
  );
}
