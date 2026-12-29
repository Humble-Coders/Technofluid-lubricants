import { X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  NEXT_ORDER_STATUS,
  ORDER_STATUSES,
  ORDER_STATUS_INFO,
  URGENCIES,
  URGENCY_INFO,
  canChangeOrderUrgency,
  formatINR,
  isClosedOrder,
  type OrderStatus,
  type Urgency,
} from "@technofluid/core";
import { Badge, Banner, Button, Detail, Details, Field, FormError, IconButton, Input, Section, Select, SidePanel, Table, Td, Th, Tr } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { canSeePrices } from "@/lib/access";
import { setOrderStatus, setOrderUrgency, type WebsiteOrder } from "@/services/orderService";
import { orderNo, orderTime, placedByText } from "./orderText";

const MAX_NOTE = 300;

/** One website order: its products, moving it along, changing how soon things are needed, and its history. */
export function OrderPanel({ order, onClose }: { order: WebsiteOrder; onClose: () => void }) {
  const { access } = useStaff();
  const showMoney = canSeePrices(access);
  const canChange = access.rights.has("ordersChange");
  const closed = isClosedOrder(order.status);

  return (
    <SidePanel size="lg" label={`Order ${orderNo(order)}`} onClose={onClose}>
      <div className="flex shrink-0 items-start gap-2 px-6 pt-6 pb-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-ink">
            Order <span className="selectable num">{orderNo(order)}</span>
          </h2>
          <p className="mt-0.5 text-label text-ink-muted">
            {order.distributorName} · placed {orderTime(order.placedAt)}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone={ORDER_STATUS_INFO[order.status].tone}>{ORDER_STATUS_INFO[order.status].label}</Badge>
            {closed ? null : <Badge tone={URGENCY_INFO[order.urgency].tone}>{URGENCY_INFO[order.urgency].label}</Badge>}
          </div>
        </div>
        <IconButton label="Close order" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6">
        {order.status === "cancelled" && order.cancelReason ? <Banner tone="danger" title="Cancelled">{order.cancelReason}</Banner> : null}

        <Details columns={2}>
          <Detail label="Distributor">{order.distributorName}</Detail>
          <Detail label="Placed">{placedByText(order) || "—"}</Detail>
          {order.statusUpdatedBy ? (
            <Detail label="Status last changed">
              {order.statusUpdatedBy}, {orderTime(order.statusUpdatedAt)}
            </Detail>
          ) : null}
          {order.urgencyUpdatedBy ? <Detail label="Needed last changed by">{order.urgencyUpdatedBy}</Detail> : null}
        </Details>

        {canChange ? <StatusChange order={order} isAdmin={access.isAdmin} /> : null}

        <Products order={order} showMoney={showMoney} canChange={canChange} />

        <History order={order} />
      </div>
    </SidePanel>
  );
}

function StatusChange({ order, isAdmin }: { order: WebsiteOrder; isAdmin: boolean }) {
  const id = useId();
  const closed = isClosedOrder(order.status);
  const [to, setTo] = useState<OrderStatus>(NEXT_ORDER_STATUS[order.status] ?? (order.status === "pending" ? "accepted" : order.status));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (closed && !isAdmin) {
    return (
      <Banner tone="info">
        This order is {ORDER_STATUS_INFO[order.status].label.toLowerCase()}. Only an Admin can change it now.
      </Banner>
    );
  }

  const cancelling = to === "cancelled";
  const same = to === order.status;
  const save = async () => {
    setError(null);
    setDone(null);
    if (cancelling && !note.trim()) {
      setError("Say why the order is cancelled.");
      return;
    }
    setBusy(true);
    try {
      await setOrderStatus(order.id, to, note);
      setDone(`Changed to ${ORDER_STATUS_INFO[to].label}.`);
      setNote("");
      const next = NEXT_ORDER_STATUS[to];
      if (next) setTo(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Change status" className="mt-0!" description={closed ? "This order is closed. As an Admin you can still open it again." : undefined}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="New status" htmlFor={`${id}-to`}>
          <Select id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value as OrderStatus)} disabled={busy}>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s} disabled={s === order.status}>
                {ORDER_STATUS_INFO[s].label}
                {s === order.status ? " (now)" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={cancelling ? "Why is it cancelled?" : "Note"} htmlFor={`${id}-note`} optional={!cancelling}>
          <Input
            id={`${id}-note`}
            value={note}
            maxLength={MAX_NOTE}
            onChange={(e) => setNote(e.target.value)}
            placeholder={cancelling ? "e.g. Distributor asked to cancel" : "e.g. Truck booked for Monday"}
            disabled={busy}
            invalid={cancelling && Boolean(error) && !note.trim()}
          />
        </Field>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button variant={cancelling ? "danger" : "primary"} onClick={save} loading={busy} disabled={same}>
          {cancelling ? "Cancel this order" : `Change to ${ORDER_STATUS_INFO[to].label}`}
        </Button>
        {done ? <span className="text-label text-success">{done}</span> : null}
      </div>
      {error ? <FormError className="mt-3">{error}</FormError> : null}
      <p className="mt-2 text-caption text-ink-subtle">The distributor sees the new status on the website straight away.</p>
    </Section>
  );
}

function Products({ order, showMoney, canChange }: { order: WebsiteOrder; showMoney: boolean; canChange: boolean }) {
  const { user, profile } = useStaff();
  const editable = canChange && canChangeOrderUrgency(order.status) && order.lines.length > 0;
  const saved = useMemo(() => Object.fromEntries(order.lines.map((l) => [l.sku, l.urgency])) as Record<string, Urgency>, [order.lines]);
  const [draft, setDraft] = useState<Record<string, Urgency>>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = order.lines.some((l) => draft[l.sku] !== saved[l.sku]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await setOrderUrgency(order, draft, { uid: user.uid, name: profile.name });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!order.lines.length) {
    return (
      <Section title="Products">
        <p className="text-body text-ink">{order.itemsSummary || "No products listed."}</p>
        <p className="mt-1 text-caption text-ink-subtle">An older order, from before orders listed each product.</p>
      </Section>
    );
  }

  return (
    <Section title="Products" description={editable ? "How soon each product is needed can change until the order is dispatched. Very urgent = as soon as possible, Urgent = 1-2 days, Regular = 7-8 days." : undefined}>
      <Table>
        <thead>
          <tr>
            <Th>Product</Th>
            <Th align="right">Packs</Th>
            <Th>Needed</Th>
            {showMoney ? <Th align="right">Per pack</Th> : null}
            {showMoney ? <Th align="right">Amount</Th> : null}
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <Tr key={l.sku}>
              <Td>
                <span className="block font-medium">{l.productName}</span>
                <span className="block text-caption text-ink-subtle">{l.packLabel}</span>
              </Td>
              <Td num>{l.packs.toLocaleString("en-IN")}</Td>
              <Td>
                {editable ? (
                  <Select
                    aria-label={`How soon ${l.productName} ${l.packLabel} is needed`}
                    value={draft[l.sku]}
                    onChange={(e) => setDraft((d) => ({ ...d, [l.sku]: e.target.value as Urgency }))}
                    disabled={busy}
                    className="w-36"
                  >
                    {URGENCIES.map((u) => (
                      <option key={u} value={u} title={URGENCY_INFO[u].hint}>
                        {URGENCY_INFO[u].label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Badge tone={URGENCY_INFO[l.urgency].tone}>{URGENCY_INFO[l.urgency].label}</Badge>
                )}
                {l.urgency !== l.askedUrgency ? <span className="mt-0.5 block text-caption text-ink-subtle">Asked: {URGENCY_INFO[l.askedUrgency].label}</span> : null}
              </Td>
              {showMoney ? <Td num>{formatINR(l.packPricePaise)}</Td> : null}
              {showMoney ? <Td num>{formatINR(l.lineTotalPaise)}</Td> : null}
            </Tr>
          ))}
        </tbody>
      </Table>
      {editable ? (
        <div className="mt-3 flex items-center gap-3">
          <Button onClick={save} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
            Save how soon needed
          </Button>
          {changed ? (
            <Button variant="ghost" onClick={() => setDraft(saved)} disabled={busy}>
              Undo
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? <FormError className="mt-3">{error}</FormError> : null}
      {showMoney ? (
        <dl className="mt-4 ml-auto w-72 space-y-1 text-body">
          {order.discountPaise > 0 ? (
            <>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Products</dt>
                <dd className="num">{formatINR(order.subtotalPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Discount</dt>
                <dd className="num">− {formatINR(order.discountPaise)}</dd>
              </div>
            </>
          ) : null}
          <div className="flex justify-between border-t border-line pt-1 font-semibold">
            <dt>Order value</dt>
            <dd className="num">{formatINR(order.totalPaise)}</dd>
          </div>
          <p className="text-right text-caption text-ink-subtle">At the distributor price, before GST and freight.</p>
        </dl>
      ) : null}
    </Section>
  );
}

function History({ order }: { order: WebsiteOrder }) {
  return (
    <Section title="History">
      <ol className="space-y-3 border-l border-line pl-4">
        <li>
          <p className="text-body font-medium text-ink">Order placed</p>
          <p className="text-caption text-ink-subtle">
            {[placedByText(order), orderTime(order.placedAt)].filter(Boolean).join(" · ")}
          </p>
        </li>
        {order.history.map((h, i) => (
          <li key={i}>
            <p className="text-body font-medium text-ink">
              {ORDER_STATUS_INFO[h.from].label} → {ORDER_STATUS_INFO[h.to].label}
            </p>
            <p className="text-caption text-ink-subtle">
              {h.by} · {orderTime(h.at)}
            </p>
            {h.note ? <p className="selectable mt-0.5 text-label text-ink">“{h.note}”</p> : null}
          </li>
        ))}
      </ol>
    </Section>
  );
}
