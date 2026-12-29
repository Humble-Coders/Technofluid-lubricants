import { X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  NEXT_ORDER_STATUS,
  ORDER_STATUSES,
  ORDER_STATUS_INFO,
  URGENCIES,
  URGENCY_INFO,
  canChangeOrderUrgency,
  readinessLineKey,
  formatINR,
  isClosedOrder,
  type OrderStatus,
  type Urgency,
} from "@technofluid/core";
import { Badge, Banner, Button, Detail, Details, Field, FormError, IconButton, Input, Section, Select, SidePanel, Table, Td, Th, Tr } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { setOrderStatus, setOrderUrgency, type WebsiteOrder } from "@/services/orderService";
import { shownStatus, useOrderAccess } from "./orderAccess";
import { orderNo, orderTime, placedByText } from "./orderText";
import { DispatchSection } from "./DispatchSection";
import { OrderSteps } from "./OrderSteps";
import { READINESS_INFO, type OrderReadiness } from "./useReadiness";

const MAX_NOTE = 300;

/**
 * One website order: its products and their stock, moving it along, changing how soon things
 * are needed, and its history. The factory (Move orders through production) sees products only
 * and moves the order only through In production → Ready to dispatch.
 */
export function OrderPanel({ order, readiness, onClose }: { order: WebsiteOrder; readiness: OrderReadiness; onClose: () => void }) {
  const { access } = useStaff();
  const { office, showMoney, canEditStock: canLogStock } = useOrderAccess();
  const canChange = access.rights.has("ordersChange");
  const factory = !canChange && access.rights.has("ordersProduction");
  const closed = isClosedOrder(order.status);
  const status = shownStatus(order, readiness);
  const ready = readiness.byOrder.get(order.id);

  return (
    <SidePanel size="lg" label={`Order ${orderNo(order)}`} onClose={onClose}>
      <div className="flex shrink-0 items-start gap-2 px-6 pt-6 pb-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-ink">
            Order <span className="selectable num">{orderNo(order)}</span>
          </h2>
          <p className="mt-0.5 text-label text-ink-muted">
            {office ? `${order.distributorName} · ` : ""}placed {orderTime(order.placedAt)}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone={ORDER_STATUS_INFO[status].tone}>{ORDER_STATUS_INFO[status].label}</Badge>
            {closed ? null : <Badge tone={URGENCY_INFO[order.urgency].tone}>{URGENCY_INFO[order.urgency].label}</Badge>}
            {ready && readiness.known ? <Badge tone={READINESS_INFO[ready].tone}>{READINESS_INFO[ready].label}</Badge> : null}
          </div>
        </div>
        <IconButton label="Close order" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6">
        {order.deletedBy ? (
          <Banner tone="warning" title={`Deleted by ${order.deletedBy}`}>
            They deleted it before it was accepted. It isn&apos;t made or sent; it&apos;s kept here for the record only.
          </Banner>
        ) : order.status === "cancelled" && order.cancelReason ? (
          <Banner tone="danger" title="Cancelled">{order.cancelReason}</Banner>
        ) : null}

        {order.deletedBy ? null : (
        <OrderSteps
          order={order}
          canChange={canChange}
          canMarkReady={canChange || factory}
          canInvoice={canChange && access.rights.has("sales")}
          onGoTo={(part) => document.getElementById(`order-${part}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
        />
        )}

        {office ? (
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
        ) : null}

        {order.deletedBy ? null : (
        <div id="order-ready" className="scroll-mt-4">
        <DispatchSection order={order} readiness={readiness} canMarkReady={canChange || factory} canDispatch={canChange} canInvoice={canChange && access.rights.has("sales")} canLogProduction={canLogStock} office={office} />
        </div>

        )}

        {!order.deletedBy && (canChange || factory) ? <div id="order-status" className="scroll-mt-4"><StatusChange order={order} isAdmin={access.isAdmin} factory={factory} notAllInStock={readiness.known && ready !== undefined && ready !== "ready"} /></div> : null}

        <Products order={order} showMoney={showMoney} canChange={canChange} readiness={readiness} />

        <History order={order} office={office} />
      </div>
    </SidePanel>
  );
}

/** Partly ready is worked out from stock; the factory has its own two steps. */
const FACTORY_FROM: readonly OrderStatus[] = ["accepted", "in_production", "partly_ready"];
const FACTORY_TO: readonly OrderStatus[] = ["in_production", "ready_to_dispatch"];
const AUTO: readonly OrderStatus[] = ["partly_ready", "part_dispatched", "dispatched"];
const nextFor = (s: OrderStatus, factory: boolean): OrderStatus => {
  // Part dispatched: the rest goes by dispatch; nothing to suggest here.
  if (s === "part_dispatched") return s;
  let n = NEXT_ORDER_STATUS[s === "partly_ready" ? "in_production" : s] ?? s;
  if (AUTO.includes(n)) n = "delivered";
  return factory && !FACTORY_TO.includes(n) ? "ready_to_dispatch" : n;
};

function StatusChange({ order, isAdmin, factory, notAllInStock }: { order: WebsiteOrder; isAdmin: boolean; factory: boolean; notAllInStock: boolean }) {
  const id = useId();
  const closed = isClosedOrder(order.status);
  // Partly ready, Part dispatched and Dispatched follow the packs marked ready and the dispatches.
  const choices = ORDER_STATUSES.filter((s) => !AUTO.includes(s) && (!factory || FACTORY_TO.includes(s)));
  const [to, setTo] = useState<OrderStatus>(nextFor(order.status, factory));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // Rarely needed (the steps above do the usual work): hidden behind a small link.
  const [showManual, setShowManual] = useState(false);

  if (factory && !FACTORY_FROM.includes(order.status)) {
    // Packs still to send are marked ready above; the status itself is the office's now.
    if (order.status === "part_dispatched" || order.status === "ready_to_dispatch") return null;
    return (
      <Banner tone="info">
        {order.status === "pending" ? "The office hasn't accepted this order yet." : `This order is ${ORDER_STATUS_INFO[order.status].label.toLowerCase()}. The office takes it from here.`}
      </Banner>
    );
  }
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
      setTo(nextFor(to, factory));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!showManual) {
    return (
      <button type="button" onClick={() => setShowManual(true)} className="text-label font-medium text-ink-muted underline-offset-2 hover:text-ink hover:underline">
        {closed ? "Open this order again…" : "Change status by hand or cancel the order…"}
      </button>
    );
  }

  return (
    <Section title="Change status by hand" className="mt-0!" description={closed ? "This order is closed. As an Admin you can still open it again." : undefined}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="New status" htmlFor={`${id}-to`}>
          <Select id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value as OrderStatus)} disabled={busy}>
            {choices.map((s) => (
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
      {to === "ready_to_dispatch" && notAllInStock ? (
        <Banner tone="warning" className="mt-3">
          Stock records say not every product for this order is in stock yet. Mark it ready only if it really is packed and ready.
        </Banner>
      ) : null}
      {error ? <FormError className="mt-3">{error}</FormError> : null}
      <p className="mt-2 text-caption text-ink-subtle">
        {factory
          ? "Ready to dispatch marks every pack ready. To mark only some, use the Mark ready boxes above."
          : "The distributor sees the new status on the website straight away. Partly ready, Part dispatched and Dispatched follow the packs marked ready and the dispatches."}
      </p>
    </Section>
  );
}

function Products({ order, showMoney, canChange, readiness }: { order: WebsiteOrder; showMoney: boolean; canChange: boolean; readiness: OrderReadiness }) {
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
              <Td num>
                {l.packs.toLocaleString("en-IN")}
                {l.sentPacks > 0 ? (
                  <span className="block text-caption text-ink-subtle">
                    {l.sentPacks} sent, {l.packs - l.sentPacks} left
                  </span>
                ) : null}
              </Td>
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

type HistoryItem =
  | { kind: "status"; at: number; title: string; who: string; when: Date | null; note: string | null }
  | { kind: "changed"; at: number; title: string; who: string; when: Date | null; lines: string[]; note?: null }
  | { kind: "ready"; at: number; who: string; when: Date | null; lines: string[]; note?: null }
  | { kind: "dispatch"; at: number; title: string; who: string; when: Date | null; lines: string[]; note: string | null };

/**
 * Everything that happened to the order, in time order: status changes, packs marked ready
 * (how many of how many, and how many left) and dispatches (what went, what's left to send).
 */
function History({ order, office }: { order: WebsiteOrder; office: boolean }) {
  const items: HistoryItem[] = [];
  // Older data (or a screen opened before an update) may lack these lists: treat as empty.
  for (const h of order.history ?? []) {
    items.push({ kind: "status", at: h.at?.getTime() ?? 0, title: `${ORDER_STATUS_INFO[h.from].label} → ${ORDER_STATUS_INFO[h.to].label}`, who: h.by, when: h.at, note: h.note && !/^Dispatch \d+$|^Packs marked ready$/.test(h.note) ? h.note : null });
  }
  for (const c of order.changes ?? []) {
    items.push({ kind: "changed", at: c.at?.getTime() ?? 0, title: "Order changed by whoever placed it", who: c.by, when: c.at, lines: [`Now: ${c.after}`] });
  }
  for (const r of order.readyLog ?? []) {
    items.push({
      kind: "ready",
      at: (r.at?.getTime() ?? 0) - 1,
      who: r.by,
      when: r.at,
      lines: r.changes.map((c) => `${c.productName} ${c.packLabel}: ${c.to} of ${c.of} ready${c.to < c.of ? `, ${c.of - c.to} left` : ", all ready"}${c.from ? ` (was ${c.from})` : ""}`),
    });
  }
  const sentSoFar = new Map<string, number>();
  for (const d of order.dispatches ?? []) {
    for (const l of d.lines) sentSoFar.set(l.sku, (sentSoFar.get(l.sku) ?? 0) + l.packs);
    const left = order.lines.map((l) => ({ l, left: l.packs - (sentSoFar.get(l.sku) ?? 0) })).filter((x) => x.left > 0);
    items.push({
      kind: "dispatch",
      at: (d.at?.getTime() ?? 0) - 1,
      title: `Dispatch ${d.no} sent`,
      who: d.by,
      when: d.at,
      lines: [
        ...d.lines.map((l) => `${l.productName} ${l.packLabel} × ${l.packs}`),
        left.length ? `Left to send: ${left.map((x) => `${x.l.productName} ${x.l.packLabel} × ${x.left}`).join(", ")}` : "Everything sent",
      ],
      note: d.note,
    });
  }
  items.sort((a, b) => a.at - b.at);

  return (
    <Section title="History">
      <ol className="space-y-3 border-l border-line pl-4">
        <li>
          <p className="text-body font-medium text-ink">Order placed</p>
          <p className="text-caption text-ink-subtle">{[office ? placedByText(order) : "", orderTime(order.placedAt)].filter(Boolean).join(" · ")}</p>
        </li>
        {items.map((h, i) => (
          <li key={i}>
            <p className="text-body font-medium text-ink">{h.kind === "ready" ? "Packs marked ready" : h.title}</p>
            <p className="text-caption text-ink-subtle">
              {h.who} · {orderTime(h.when)}
            </p>
            {h.kind !== "status"
              ? h.lines.map((t, n) => (
                  <p key={n} className="mt-0.5 text-label text-ink">
                    {t}
                  </p>
                ))
              : null}
            {h.note ? <p className="selectable mt-0.5 text-label text-ink">“{h.note}”</p> : null}
          </li>
        ))}
      </ol>
    </Section>
  );
}
