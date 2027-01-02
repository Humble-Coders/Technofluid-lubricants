import { EnquiriesScreen } from "@/features/enquiries/EnquiriesScreen";
import { createHashRouter, Navigate, Outlet, RouterProvider, useLocation } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { ScreenError } from "@/components/ScreenError";
import { Spinner } from "@/components/ui";
import { canOpen } from "@/lib/access";
import { BlockedScreen } from "@/features/auth/BlockedScreen";
import { SessionProvider, useSession, useStaff } from "@/features/auth/session";
import { SignInScreen } from "@/features/auth/SignInScreen";
import { DashboardScreen } from "@/features/dashboard/DashboardScreen";
import { ComingNext, NoAccess } from "@/features/placeholder/ComingNext";
import { ProductsScreen } from "@/features/products/ProductsScreen";
import { StockScreen } from "@/features/stock/StockScreen";
import { ApprovalsScreen } from "@/features/approvals/ApprovalsScreen";
import { ToFillScreen } from "@/features/tofill/ToFillScreen";
import { CompaniesScreen } from "@/features/companies/CompaniesScreen";
import { GroupReportScreen } from "@/features/companies/GroupReportScreen";
import { NewSaleScreen } from "@/features/sales/NewSaleScreen";
import { SaleDetail } from "@/features/sales/SaleDetail";
import { SalesScreen } from "@/features/sales/SalesScreen";
import { NewPurchaseScreen } from "@/features/purchases/NewPurchaseScreen";
import { PurchaseDetail } from "@/features/purchases/PurchaseDetail";
import { PurchasesScreen } from "@/features/purchases/PurchasesScreen";
import { TeamScreen } from "@/features/team/TeamScreen";
import { SettingsScreen } from "@/features/settings/SettingsScreen";
import { InvoiceNumbersScreen } from "@/features/sales/InvoiceNumbersScreen";
import { ServicesScreen } from "@/features/sales/ServicesScreen";
import { UpdatePrompt } from "@/features/updates/UpdatePrompt";
import { EntitiesScreen } from "@/features/entities/EntitiesScreen";
import { ExpensesScreen } from "@/features/money/ExpensesScreen";
import { MoneyScreen } from "@/features/money/MoneyScreen";
import { RegisterHistory } from "@/features/money/RegisterHistory";
import { ReportsScreen } from "@/features/reports/ReportsScreen";
import { OrdersScreen } from "@/features/orders/OrdersScreen";
import { WebsiteAccountsScreen } from "@/features/websiteAccounts/WebsiteAccountsScreen";
import { FieldScreen } from "@/features/field/FieldScreen";

/** Shows a screen only to roles allowed to open it (UX only — rules + Functions are the real gate). */
function Guarded() {
  const { role, access } = useStaff();
  const { pathname } = useLocation();
  return canOpen(access, pathname) ? <Outlet /> : <NoAccess />;
}

// Hash routing: the shipped app loads from a local file, where path routing can't work.
const router = createHashRouter([
  {
    element: <AppShell />,
    children: [
      // Production is now the "To make" tab of Orders & production (29 Dec 2026); the old
      // address still works (outside the guard, which knows only the menu's addresses).
      { path: "production", element: <Navigate to="/orders?tab=make" replace /> },
      {
        element: <Guarded />,
        // A crash in one screen keeps the menu and shows a plain message (never the raw error page).
        errorElement: <ScreenError />,
        children: [
          { index: true, element: <DashboardScreen /> },
          { path: "products", element: <ProductsScreen /> },
          { path: "sales", element: <SalesScreen /> },
          { path: "sales/new", element: <NewSaleScreen /> },
          { path: "sales/:saleId", element: <SaleDetail /> },
          { path: "customers", element: <EntitiesScreen /> },
          { path: "orders", element: <OrdersScreen /> },
          { path: "website-accounts", element: <WebsiteAccountsScreen /> },
          { path: "field", element: <FieldScreen /> },
          { path: "enquiries", element: <EnquiriesScreen /> },
          { path: "payments", element: <MoneyScreen /> },
          { path: "payments/registers/:registerId", element: <RegisterHistory /> },
          { path: "stock", element: <StockScreen /> },
          { path: "purchases", element: <PurchasesScreen /> },
          { path: "purchases/new", element: <NewPurchaseScreen /> },
          { path: "purchases/:purchaseId", element: <PurchaseDetail /> },
          { path: "expenses", element: <ExpensesScreen /> },
          { path: "reports", element: <ReportsScreen /> },
          { path: "approvals", element: <ApprovalsScreen /> },
          { path: "to-fill", element: <ToFillScreen /> },
          { path: "companies", element: <CompaniesScreen /> },
          { path: "companies/report", element: <GroupReportScreen /> },
          { path: "settings", element: <SettingsScreen /> },
          { path: "sales/numbers", element: <InvoiceNumbersScreen /> },
          { path: "sales/services", element: <ServicesScreen /> },
          { path: "team", element: <TeamScreen /> },
          { path: "*", element: <NoAccess /> },
        ],
      },
    ],
  },
]);

function Gate() {
  const { session } = useSession();
  switch (session.status) {
    case "loading":
      return (
        <div className="flex h-full items-center justify-center">
          <Spinner className="size-5" />
        </div>
      );
    case "signedOut":
      return <SignInScreen />;
    case "blocked":
      return <BlockedScreen email={session.user.email} reason={session.reason} />;
    case "ready":
      return <RouterProvider router={router} />;
  }
}

export function App() {
  return (
    <SessionProvider>
      <Gate />
      <UpdatePrompt />
    </SessionProvider>
  );
}
