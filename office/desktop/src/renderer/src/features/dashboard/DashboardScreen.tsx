import { Boxes, ChevronRight, FileWarning, Plus, ReceiptIndianRupee, ShoppingCart, Tag, Truck, Wallet } from "lucide-react";
import { useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { Button, Page, PageHeader, Section } from "@/components/ui";
import { canOpen, canSeePrices } from "@/lib/access";
import { useStaff } from "@/features/auth/session";
import { useProducts } from "@/hooks/useProducts";
import { FinanceSections } from "./FinanceSections";
import { CompanySwitcher } from "@/features/companies/CompanySwitcher";
import { useDateRange } from "@/components/DateRangeFilter";

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

const todayText = () => new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/**
 * The first screen: the day's headline figures as cards (money in cash & bank, sold today,
 * what customers owe and what we owe), the cash & bank accounts, the everyday actions as
 * buttons, and a short list of what needs attention. Only what this login may open shows.
 */
export function DashboardScreen() {
  const navigate = useNavigate();
  const { profile, role, access } = useStaff();
  const prices = canSeePrices(access);
  const products = useProducts({ withPrices: prices });
  const seesMoney = canOpen(access, "/payments");
  const dates = useDateRange("today");

  const attention = useMemo(() => {
    if (products.status !== "ready") return [];
    const list = products.data;
    const unpriced = prices ? list.filter((p) => p.dealerPricePaise === null).length : 0;
    const noHsn = new Set(list.filter((p) => !/^(\d{6}|\d{8})$/.test(p.hsnCode ?? "")).map((p) => p.productKey)).size;
    return [
      unpriced ? { key: "price", icon: Tag, text: `${unpriced.toLocaleString("en-IN")} product packs have no price yet`, hint: "They can't be billed until priced", to: "/to-fill" } : null,
      noHsn && canOpen(access, "/products") ? { key: "hsn", icon: FileWarning, text: `${noHsn.toLocaleString("en-IN")} products have no HSN code`, hint: "Needed for e-invoices (also asked while billing)", to: "/products" } : null,
    ].filter((x): x is NonNullable<typeof x> => x !== null && canOpen(access, x.to));
  }, [products, prices, access]);

  const actions = [
    { to: "/sales/new", label: "New sale", icon: ReceiptIndianRupee, primary: true },
    { to: "/payments", label: "Record money", icon: Wallet },
    { to: "/purchases/new", label: "New purchase", icon: Truck },
    { to: "/expenses", label: "Add expense", icon: ShoppingCart },
    { to: "/stock", label: "Stock", icon: Boxes },
  ].filter((a) => canOpen(access, a.to));

  return (
    <Page>
      <PageHeader title={`${greeting()}, ${profile.name.split(" ")[0]}`} subtitle={todayText()} />
      <CompanySwitcher variant="page" />

      {actions.length ? (
        <div className="mb-8 flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button key={a.to} variant={a.primary ? "primary" : "secondary"} icon={a.primary ? <Plus /> : <a.icon />} onClick={() => navigate(a.to)}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}

      {/* Money first for Admin and Accounts; Stock & Production never sees money. */}
      {seesMoney ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">{dates.controls}</div>
          <FinanceSections isAdmin={role === "admin"} canSeeSales={canOpen(access, "/sales")} from={dates.from} to={dates.to} rangeLabel={dates.label} />
        </>
      ) : null}

      {attention.length ? (
        <Section title="Needs attention">
          <ul className="overflow-hidden rounded-sheet border border-line bg-surface">
            {attention.map((a) => (
              <li key={a.key} className="border-b border-line-row last:border-b-0">
                <Link to={a.to} className="group flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-hover">
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning [&_svg]:size-4" aria-hidden>
                    <a.icon />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-medium text-ink">{a.text}</span>
                    <span className="block text-caption text-ink-subtle">{a.hint}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </Page>
  );
}
