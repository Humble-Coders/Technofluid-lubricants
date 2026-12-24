import clsx from "clsx";
import { Boxes, ReceiptIndianRupee, Scale } from "lucide-react";
import { useState } from "react";
import { Page, PageHeader } from "@/components/ui";
import { MoneyOwedReportView } from "./MoneyOwedReport";
import { ReportActionsSlot } from "./reportParts";
import { SalesReportView } from "./SalesReport";
import { StockValueReportView } from "./StockValueReport";

type Tab = "owed" | "sales" | "stock";

/** Each report says what question it answers. */
const REPORTS: Array<{ key: Tab; title: string; hint: string; icon: typeof Scale }> = [
  { key: "owed", title: "Who owes money", hint: "What customers owe you and what you owe suppliers", icon: Scale },
  { key: "sales", title: "What we sold", hint: "Sales by product, pack or customer, for any dates", icon: ReceiptIndianRupee },
  { key: "stock", title: "Stock worth", hint: "What the stock in the warehouse is worth today", icon: Boxes },
];

/**
 * Reports (Admin, Accounts — brief: docs/office/reports-brief.md): money owed, sales by
 * product, stock value. Read-only: each report is read once and refreshed on demand;
 * nothing is written and nothing goes to the books.
 */
export function ReportsScreen() {
  const [tab, setTab] = useState<Tab>("owed");
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  return (
    <Page>
      <PageHeader title="Reports" actions={<div ref={setActions} className="flex items-center gap-2" />} />
      <div role="tablist" aria-label="Reports" className="mb-8 grid grid-cols-1 gap-3 md:grid-cols-3">
        {REPORTS.map((r) => (
          <button
            key={r.key}
            type="button"
            role="tab"
            aria-selected={tab === r.key}
            onClick={() => setTab(r.key)}
            className={clsx(
              "flex items-start gap-3 rounded-sheet border p-4 text-left transition-colors",
              tab === r.key ? "border-accent bg-accent-50 ring-1 ring-accent" : "border-line bg-surface shadow-card hover:border-accent/40",
            )}
          >
            <span className={clsx("inline-flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-[18px]", tab === r.key ? "bg-accent text-white" : "bg-surface-alt text-ink-muted")} aria-hidden>
              <r.icon />
            </span>
            <span className="min-w-0">
              <span className="block text-body font-semibold text-ink">{r.title}</span>
              <span className="mt-0.5 block text-caption text-ink-muted">{r.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <ReportActionsSlot.Provider value={actions}>{tab === "owed" ? <MoneyOwedReportView /> : tab === "sales" ? <SalesReportView /> : <StockValueReportView />}</ReportActionsSlot.Provider>
    </Page>
  );
}
