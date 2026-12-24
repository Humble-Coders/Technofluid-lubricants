import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Banknote, ChevronRight, Landmark, Link2Off, Pencil, ReceiptIndianRupee, RefreshCw, Truck, Users, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { formatINR, isCancelled, type MoneyAccountRef } from "@technofluid/core";
import { Badge, Banner, Button, IconButton, LoadingState, Section } from "@/components/ui";
import { SummaryCard } from "@/components/SummaryCard";
import { usePurchases } from "@/hooks/usePurchases";
import { useSales } from "@/hooks/useSales";
import { CorrectionDialog } from "@/features/money/MoneyForms";
import { useEntities, useEntityBalances } from "@/hooks/useEntities";
import { useMoneyEntries, useRegisterBalances, useRegisters } from "@/hooks/useMoney";
import type { RegisterRow } from "@/services/moneyService";

/**
 * The dashboard's money part, for Admin and Accounts: four headline cards (cash & bank, sold
 * today, what customers owe us, what we owe suppliers), then each cash & bank account with its
 * balance (click to see its entries; Admins get a pencil to correct a balance). Balances come
 * from the books (Humble Ledger); one not known yet shows "-", never a fake ₹0.00.
 */
export function FinanceSections({ isAdmin, canSeeSales, from, to, rangeLabel }: { isAdmin: boolean; canSeeSales: boolean; from: string; to: string; rangeLabel: string }) {
  const navigate = useNavigate();
  const registers = useRegisters();
  const books = useRegisterBalances();
  const entities = useEntities();
  const [savedKey, setSavedKey] = useState(0);
  const partyBooks = useEntityBalances(savedKey);
  const [correcting, setCorrecting] = useState<RegisterRow | null>(null);
  const sales = useSales(from, to);
  const purchases = usePurchases(from, to);
  const entries = useMoneyEntries(from, to);

  const regs = useMemo(() => (registers.status === "ready" ? registers.data.filter((r) => r.isActive && !r.placeholder) : []), [registers]);
  const cash = regs.filter((r) => r.kind === "CASH");
  const bank = regs.filter((r) => r.kind === "BANK");
  const balanceOf = (r: RegisterRow): number | null => books.balances?.[r.id] ?? null;
  const totalOf = (list: RegisterRow[]): number | null => {
    if (!books.balances || list.length === 0) return list.length === 0 ? 0 : null;
    let sum = 0;
    for (const r of list) {
      const b = balanceOf(r);
      if (b === null) return null;
      sum += b;
    }
    return sum;
  };

  const parties = useMemo(() => (entities.status === "ready" ? entities.data : []), [entities]);
  const owed = useMemo(() => {
    if (!partyBooks.balances) return null;
    let toReceive = 0;
    let toGive = 0;
    let receiveCount = 0;
    let giveCount = 0;
    for (const e of parties) {
      const b = partyBooks.balances[e.id]?.balancePaise ?? 0;
      if (b > 0) {
        toReceive += b;
        receiveCount++;
      } else if (b < 0) {
        toGive += -b;
        giveCount++;
      }
    }
    return { toReceive, toGive, receiveCount, giveCount };
  }, [parties, partyBooks.balances]);

  const refreshing = books.loading || partyBooks.loading;
  const refresh = () => {
    void books.retry();
    void partyBooks.retry();
  };
  // Ctrl/⌘+R refreshes the figures (not the window), as on Money in & out.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r") {
        e.preventDefault();
        refresh();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const waiting = !books.balances && !books.error;
  const booksError = books.error ?? partyBooks.error;

  const allMoney = totalOf(regs);
  const openAccount = (r: RegisterRow) => navigate(`/payments/registers/${r.id}`, { state: { back: { to: "/", label: "Dashboard" } } });
  const liveSales = sales.status === "ready" ? sales.data.filter((s) => s.status === "ACTIVE") : null;
  const sold = liveSales ? liveSales.reduce((sum, s) => sum + s.totals.grandTotalPaise, 0) : null;
  // Money that really moved in these dates: paid with an invoice or bill, plus money in & out
  // entries (a reversed one stops counting; money moved between our own accounts doesn't count).
  const moved = useMemo(() => {
    if (sales.status !== "ready" || purchases.status !== "ready" || entries.status !== "ready") return null;
    const isOwn = (s: MoneyAccountRef) => s.kind === "CASH" || s.kind === "BANK";
    let inPaise = sales.data.reduce((sum, s) => sum + s.payments.filter((p) => !p.carried).reduce((a, p) => a + p.amountPaise, 0), 0);
    let outPaise = purchases.data.reduce((sum, p) => sum + p.payments.filter((x) => !x.carried).reduce((a, x) => a + x.amountPaise, 0), 0);
    for (const e of entries.data) {
      if (e.reversesEntryId || isCancelled(e, e.mirrorStatus) || e.isCorrection) continue;
      if (isOwn(e.to) && !isOwn(e.from)) inPaise += e.amountPaise;
      else if (isOwn(e.from) && !isOwn(e.to)) outPaise += e.amountPaise;
    }
    return { inPaise, outPaise };
  }, [sales, purchases, entries]);
  const movedLoading = sales.status === "loading" || purchases.status === "loading" || entries.status === "loading";

  return (
    <>
      {booksError ? (
        <Banner
          tone="warning"
          className="mb-4"
          action={
            <Button size="sm" onClick={refresh} loading={refreshing}>
              Retry
            </Button>
          }
        >
          Couldn't reach the books: {booksError}. The figures shown may be out of date.
        </Banner>
      ) : null}

      <h2 className="mb-3 text-title font-semibold text-ink">{rangeLabel}</h2>
      <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {canSeeSales ? (
          <SummaryCard
            icon={<ReceiptIndianRupee />}
            tone="info"
            label="Sold"
            value={sold === null ? "-" : formatINR(sold)}
            loading={sales.status === "loading"}
            sub={liveSales ? `${liveSales.length} ${liveSales.length === 1 ? "invoice" : "invoices"}` : undefined}
            onClick={() => navigate("/sales")}
          />
        ) : null}
        <SummaryCard
          icon={<ArrowDownLeft />}
          tone="success"
          label="Money received"
          value={moved ? formatINR(moved.inPaise) : "-"}
          loading={movedLoading}
          sub="Into cash & bank"
          onClick={() => navigate("/payments")}
        />
        <SummaryCard
          icon={<ArrowUpRight />}
          tone="warning"
          label="Money paid out"
          value={moved ? formatINR(moved.outPaise) : "-"}
          loading={movedLoading}
          sub="To suppliers and expenses"
          onClick={() => navigate("/payments")}
        />
      </div>

      <h2 className="mb-3 text-title font-semibold text-ink">Right now</h2>
      <div className="mb-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard
          icon={<Wallet />}
          tone="brand"
          label="Cash & bank"
          value={allMoney === null ? "-" : formatINR(allMoney)}
          loading={waiting && refreshing}
          sub={`Cash ${totalOf(cash) === null ? "-" : formatINR(totalOf(cash)!)} · Bank ${totalOf(bank) === null ? "-" : formatINR(totalOf(bank)!)}`}
          onClick={() => navigate("/payments")}
        />
        <SummaryCard
          icon={<Users />}
          tone="success"
          label="Customers owe you"
          value={owed ? formatINR(owed.toReceive) : "-"}
          loading={!owed && partyBooks.loading}
          sub={owed ? `${owed.receiveCount} ${owed.receiveCount === 1 ? "customer" : "customers"}` : undefined}
          onClick={() => navigate("/customers?show=receivable")}
        />
        <SummaryCard
          icon={<Truck />}
          tone="warning"
          label="You owe suppliers"
          value={owed ? formatINR(owed.toGive) : "-"}
          loading={!owed && partyBooks.loading}
          sub={owed ? `${owed.giveCount} ${owed.giveCount === 1 ? "supplier" : "suppliers"}` : undefined}
          onClick={() => navigate("/customers?show=payable")}
        />
      </div>

      <Section
        title="Cash & bank accounts"
        description={waiting && !refreshing ? "Waiting for the books. A dash means not known yet." : "Click one to see its money in and out."}
        action={
          <Button size="sm" variant="ghost" icon={<RefreshCw />} onClick={refresh} loading={refreshing} title="Refresh the figures (Ctrl+R)">
            {refreshing ? "Updating…" : "Refresh"}
          </Button>
        }
      >
        {registers.status === "loading" ? (
          <LoadingState label="Loading accounts…" className="py-10" />
        ) : regs.length === 0 ? (
          <p className="text-label text-ink-subtle">No cash or bank accounts yet.</p>
        ) : (
          <ul className="overflow-hidden rounded-sheet border border-line bg-surface">
            {[...cash, ...bank].map((r) => {
              const balance = balanceOf(r);
              const onBooks = r.syncStatus === "SYNCED";
              const Icon = r.kind === "CASH" ? Banknote : Landmark;
              return (
                <li key={r.id} className="group flex min-h-14 items-center gap-3 border-b border-line-row px-4 last:border-b-0 hover:bg-hover">
                  <button type="button" onClick={() => openAccount(r)} className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left" title={`See every entry in ${r.name}`}>
                    <span className={clsx("inline-flex size-8 shrink-0 items-center justify-center rounded-full [&_svg]:size-4", r.kind === "CASH" ? "bg-success-soft text-success" : "bg-info-soft text-info")} aria-hidden>
                      <Icon />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium text-ink">{r.name}</span>
                      <span className="block text-caption text-ink-subtle">{r.kind === "CASH" ? "Cash" : "Bank"}</span>
                    </span>
                    {onBooks ? null : (
                      <span title={r.hlSyncError ?? "Waiting for its account in the books to be created."}>
                        <Badge tone="warning">
                          <Link2Off className="size-3" aria-hidden /> Not on the books yet
                        </Badge>
                      </span>
                    )}
                    <Amount paise={balance} />
                    <ChevronRight className="size-4 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden />
                  </button>
                  {isAdmin ? (
                    <IconButton label={`Correct the balance of ${r.name}`} size="sm" onClick={() => setCorrecting(r)} disabled={balance === null || !onBooks}>
                      <Pencil />
                    </IconButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {correcting ? (
        <CorrectionDialog
          parties={parties}
          registers={regs}
          partyBalances={partyBooks.balances}
          registerBalances={books.balances}
          initialTarget={`R:${correcting.id}`}
          onClose={(id) => {
            setCorrecting(null);
            if (id) {
              setSavedKey((k) => k + 1);
              void books.retry();
            }
          }}
        />
      ) : null}
    </>
  );
}


/** A balance from the books: "-" while not known (never ₹0.00), red when below zero. */
function Amount({ paise }: { paise: number | null }) {
  if (paise === null)
    return (
      <span className="text-ink-subtle">
        <span aria-hidden>-</span>
        <span className="sr-only">not known yet</span>
      </span>
    );
  return <span className={clsx("num", paise < 0 && "text-danger")}>{formatINR(paise)}</span>;
}
