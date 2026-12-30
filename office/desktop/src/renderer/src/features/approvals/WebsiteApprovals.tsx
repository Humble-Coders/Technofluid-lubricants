import { Check, ExternalLink, ShoppingBag, UserCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { formatINR } from "@technofluid/core";
import { Badge, Button, FormError } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { orderItemsText, orderNo } from "@/features/orders/orderText";
import { ApproveDialog } from "@/features/websiteAccounts/parts";
import { usePendingAccounts, usePendingOrders } from "@/hooks/useApprovals";
import { setOrderStatus, type WebsiteOrder } from "@/services/orderService";
import type { WebsiteDealer, WebsiteDistributor } from "@/services/websiteAccountService";

const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const ROW = "border-b border-line-row py-4";

/** What this login may approve from the website side. */
export function useWebsiteApprovalRights() {
  const { access } = useStaff();
  return { accounts: access.isAdmin, orders: access.isAdmin || access.rights.has("ordersChange") };
}

/** Website accounts and orders waiting, for the Approvals screen and the menu count. */
export function useWebsiteWaiting(enabled = true) {
  const can = useWebsiteApprovalRights();
  const accounts = usePendingAccounts(enabled && can.accounts);
  const orders = usePendingOrders(enabled && can.orders);
  const acc = can.accounts && accounts.status === "ready" ? accounts.data : { distributors: [], dealers: [] };
  const ord = can.orders && orders.status === "ready" ? orders.data : [];
  const error = (can.accounts && accounts.status === "error" ? accounts.message : null) ?? (can.orders && orders.status === "error" ? orders.message : null);
  const loading = (can.accounts && accounts.status === "loading") || (can.orders && orders.status === "loading");
  return { distributors: acc.distributors, dealers: acc.dealers, orders: ord, count: acc.distributors.length + acc.dealers.length + ord.length, loading, error };
}

export type Waiting = ReturnType<typeof useWebsiteWaiting>;

export type PendingAccount = { kind: "distributor"; a: WebsiteDistributor } | { kind: "dealer"; a: WebsiteDealer };

/**
 * The set-password step for a waiting account. Kept by the screen, not the row: once approved
 * the row leaves the list, and the dialog must stay to show the password and WhatsApp message.
 */
export function ApproveAccountDialog({ account, onClose }: { account: PendingAccount; onClose: () => void }) {
  const a = account.a;
  return <ApproveDialog kind={account.kind} id={a.id} name={a.name} phone={a.phone} ownLogin={account.kind === "distributor" ? account.a.ownLogin : false} onClose={onClose} />;
}

/** One row per distributor / dealer waiting: approving opens the same set-password step. */
export function AccountApprovalCard({ account, distributors, onApprove }: { account: PendingAccount; distributors: WebsiteDistributor[]; onApprove: () => void }) {
  const a = account.a;
  const dealerOf = account.kind === "dealer" ? account.a.distributorName : null;
  const blocked =
    account.kind === "dealer" && distributors.some((d) => d.id === account.a.distributorId) ? `Approve the distributor ${account.a.distributorName} first.` : null;
  return (
    <article className={ROW}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <UserCheck className="size-4 text-ink-subtle" aria-hidden />
        <h3 className="text-body font-semibold text-ink">
          New {account.kind}: {a.name}
        </h3>
        <Badge tone="warning">Waiting</Badge>
        <span className="flex-1" />
        <span className="text-caption text-ink-subtle">{when(a.createdAt)}</span>
      </header>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-ink-muted">
        <span>{a.phone || "No mobile"}</span>
        <span>{a.email}</span>
        {dealerOf ? <span>Dealer of {dealerOf}</span> : null}
        {account.kind === "distributor" && account.a.segment ? <span>{account.a.segment}</span> : null}
        {account.kind === "distributor" && account.a.ownLogin ? <span>Signed up on the website</span> : null}
        <span className="flex-1" />
        <Button variant="primary" size="sm" icon={<Check />} onClick={onApprove} disabled={Boolean(blocked)} title={blocked ?? undefined}>
          Approve…
        </Button>
      </div>
      {blocked ? <p className="mt-1 text-caption text-ink-subtle">{blocked}</p> : null}
    </article>
  );
}

/** One row per website order waiting to be accepted. */
export function OrderApprovalCard({ order: o }: { order: WebsiteOrder }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await setOrderStatus(o.id, "accepted", "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <article className={ROW}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <ShoppingBag className="size-4 text-ink-subtle" aria-hidden />
        <h3 className="text-body font-semibold text-ink">
          Website order {orderNo(o)}: {o.distributorName}
        </h3>
        <Badge tone="warning">Waiting to be accepted</Badge>
        <span className="flex-1" />
        <span className="text-caption text-ink-subtle">
          {o.placedBy ? `Placed by ${o.placedBy.name} · ` : ""}
          {when(o.placedAt)}
        </span>
      </header>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-ink-muted">
        <span className="min-w-0 flex-1 truncate" title={orderItemsText(o)}>
          {orderItemsText(o)}
        </span>
        {o.totalPaise ? <span className="num text-ink">{formatINR(o.totalPaise)}</span> : null}
        <Button size="sm" icon={<ExternalLink />} onClick={() => navigate(`/orders?order=${o.id}`)}>
          Open
        </Button>
        <Button variant="primary" size="sm" icon={<Check />} onClick={() => void accept()} loading={busy}>
          Accept
        </Button>
      </div>
      {error ? <FormError className="mt-2">{error}</FormError> : null}
    </article>
  );
}
