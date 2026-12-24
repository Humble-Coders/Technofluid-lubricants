import clsx from "clsx";
import { Plus, Truck } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { formatINR } from "@technofluid/core";
import { Button, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, StatTile, StatTiles, Table, TableFooter, Td, Th, Tr, Badge } from "@/components/ui";
import { useDateRange } from "@/components/DateRangeFilter";
import { PaidBadge } from "@/features/sales/saleBadges";
import { usePurchases, usePurchasesPaid } from "@/hooks/usePurchases";
import { PurchaseBooksStatus } from "./purchaseBadges";

type PaidFilter = "all" | "UNPAID" | "PART_PAID" | "PAID" | "CANCELLED";


/**
 * Suppliers & purchases (Admin, Accounts): every supplier bill in a date range, with
 * what's been paid on it (from our records) and its state in the books. New purchase
 * opens the bill form; a row opens the bill.
 */
export function PurchasesScreen() {
  const navigate = useNavigate();
  const dates = useDateRange("month", { order: true });
  const { from, to } = dates;
  const purchases = usePurchases(from, to);
  const rows = useMemo(() => (purchases.status === "ready" ? purchases.data : []), [purchases]);
  const paid = usePurchasesPaid(rows);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PaidFilter>("all");

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((p) => {
      if (filter !== "all" && paid.get(p.id)?.state !== filter) return false;
      const text = `${p.ref} ${p.billNo} ${p.supplier.name} ${p.supplier.gstin ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [rows, paid, search, filter]);

  const live = rows.filter((p) => p.status === "ACTIVE");
  const bought = live.reduce((sum, p) => sum + p.billTotalPaise, 0);
  const due = live.reduce((sum, p) => sum + (paid.get(p.id)?.duePaise ?? 0), 0);

  return (
    <Page>
      <PageHeader
        title="Suppliers & purchases"
        actions={
          <Button variant="primary" icon={<Plus />} onClick={() => navigate("/purchases/new")}>
            New purchase
          </Button>
        }
        toolbar={
          <>
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="PB ref, bill no., supplier or GSTIN" aria-label="Search" />
            {dates.controls}
            <FilterSelect
              label="Paid"
              value={filter}
              onChange={(v) => setFilter(v as PaidFilter)}
              options={[
                ["all", "All bills"],
                ["UNPAID", "Unpaid"],
                ["PART_PAID", "Part paid"],
                ["PAID", "Paid"],
                ["CANCELLED", "Cancelled"],
              ]}
            />
          </>
        }
      />

      <StatTiles>
        <StatTile label="Bills" value={String(live.length)} loading={purchases.status === "loading"} />
        <StatTile label="Purchases in these dates" value={formatINR(bought)} loading={purchases.status === "loading"} />
        <StatTile label="Still to pay on these" value={formatINR(due)} tone={due > 0 ? "warning" : undefined} loading={purchases.status === "loading"} />
      </StatTiles>

      {purchases.status === "loading" ? (
        <LoadingState />
      ) : purchases.status === "error" ? (
        <ErrorState>{purchases.message}</ErrorState>
      ) : shown.length === 0 ? (
        <EmptyState icon={<Truck />} title={rows.length ? "No bill matches" : "No purchases in these dates"}>
          {rows.length ? "Try other words or another filter." : "Record a supplier's bill with New purchase."}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Ref</Th>
                <Th>Bill no.</Th>
                <Th>Bill date</Th>
                <Th>Supplier</Th>
                <Th align="right">Total</Th>
                <Th>Paid</Th>
                <Th>Books</Th>
              </tr>
            </thead>
            <tbody>
              {(dates.order === "new" ? shown : [...shown].reverse()).map((p) => {
                const pp = paid.get(p.id);
                const off = p.status === "CANCELLED" ? "text-ink-subtle" : undefined;
                return (
                  <Tr key={p.id} onOpen={() => navigate(`/purchases/${p.id}`)}>
                    <Td className={clsx("num font-medium whitespace-nowrap", off)}>
                      <span className={clsx(p.status === "CANCELLED" && "line-through")}>{p.ref}</span>
                      {p.replaces ? (
                        <Badge tone="info" className="ml-1.5" title={`Changed from ${p.replaces.ref}`}>
                          Edited
                        </Badge>
                      ) : p.cancel?.replacedBy ? (
                        <span className="ml-1.5 text-caption font-normal text-ink-subtle">→ {p.cancel.replacedBy.ref}</span>
                      ) : null}
                    </Td>
                    <Td className={clsx("whitespace-nowrap", off)}>{p.billNo}</Td>
                    <Td className={clsx("num whitespace-nowrap", off)}>{p.billDate}</Td>
                    <Td className={off}>{p.supplier.name}</Td>
                    <Td num className={off}>
                      {formatINR(p.billTotalPaise)}
                    </Td>
                    <Td>{pp ? <PaidBadge paid={pp} stacked /> : null}</Td>
                    <Td>
                      <PurchaseBooksStatus purchase={p} />
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          <TableFooter shown={shown.length} total={rows.length} noun={rows.length === 1 ? "bill" : "bills"} />
        </>
      )}
    </Page>
  );
}
