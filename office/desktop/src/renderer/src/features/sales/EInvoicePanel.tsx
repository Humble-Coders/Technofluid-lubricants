import clsx from "clsx";
import { CircleCheck, FileCheck2, RefreshCw, Truck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatINR } from "@technofluid/core";
import { Badge, Banner, Button, Dialog, Field, FormError, Input, Select, Spinner } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import {
  CANCEL_REASONS,
  cancelEInvoice,
  checkEInvoice,
  makeEInvoice,
  makeEwayBill,
  refreshEInvoice,
  watchEInvoiceSettings,
  type CancelReason,
  type EInvoiceSettingsView,
  type EwbDetails,
} from "@/services/einvoiceService";
import type { SaleRow } from "@/services/saleService";

const EWB_FROM_PAISE = 5_000_000; // ₹50,000 incl. GST
const DAY_MS = 86_400_000;

/**
 * GST e-invoice + e-way bill for one invoice (22 Dec 2026). Checks first (in plain words, with
 * where to fix it), then one button. The e-way bill can come with the e-invoice or later. Cancel
 * within 24 hours: the e-way bill goes first, then the e-invoice.
 */
export function EInvoicePanel({ sale }: { sale: SaleRow }) {
  const { access } = useStaff();
  const [settings, setSettings] = useState<EInvoiceSettingsView | null | undefined>(undefined);
  useEffect(() => watchEInvoiceSettings(setSettings), []);
  const e = sale.einvoice;
  const needsEwb = sale.totals.grandTotalPaise > EWB_FROM_PAISE;
  const [withEwb, setWithEwb] = useState(needsEwb);
  const [ewb, setEwb] = useState<EwbDetails>({ transporterId: "", transporterName: sale.dispatch?.transport ?? "", vehicleNo: sale.dispatch?.vehicleNo ?? "", distanceKm: "", lrNo: "", lrDate: sale.invoiceDate });
  const [problems, setProblems] = useState<string[] | null>(null);
  const [needed, setNeeded] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<"irn" | "ewb" | null>(null);
  const canMake = access.rights.has("sales");
  const canCancel = access.rights.has("salesChange");
  const cancelled = sale.status === "CANCELLED";
  const generated = e?.status === "GENERATED";
  const ewbWanted = generated ? !e?.ewb || e.ewb.status !== "GENERATED" : withEwb;

  // Check the invoice (again) whenever it or the e-way bill details change.
  const ewbKey = JSON.stringify(ewb);
  useEffect(() => {
    if (cancelled || generated || e?.status === "CANCELLED" || !canMake) return;
    let live = true;
    const t = setTimeout(() => {
      checkEInvoice(sale.id, withEwb ? (JSON.parse(ewbKey) as EwbDetails) : null)
        .then((r) => {
          if (!live) return;
          setNeeded(r.needed);
          setProblems(r.problems);
        })
        .catch((err) => live && setError(err instanceof Error ? err.message : String(err)));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `sale` too: a fix elsewhere (HSN on a product, the buyer's PIN) shows up as a new snapshot.
  }, [sale, withEwb, ewbKey, cancelled, generated, e?.status, canMake]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelUntil = useMemo(() => (e?.at ? new Date(e.at.getTime() + DAY_MS) : null), [e?.at]);
  const ewbCancelUntil = e?.ewb?.at ? new Date(e.ewb.at.getTime() + DAY_MS) : null;
  const stillCancellable = cancelUntil ? Date.now() < cancelUntil.getTime() : false;

  if (cancelled && !e) return null;
  if (settings === undefined) return null;

  return (
    <section className="rounded-control border border-line p-4" aria-label="E-invoice and e-way bill">
      <div className="mb-3 flex items-center gap-2">
        <FileCheck2 className="size-4 text-ink-muted" aria-hidden />
        <h2 className="text-title font-semibold text-ink">E-invoice & e-way bill</h2>
        {generated ? <Badge tone="success">E-invoice made</Badge> : null}
        {e?.status === "CANCELLED" ? <Badge tone="danger">E-invoice cancelled</Badge> : null}
        {e?.status === "UNKNOWN" ? <Badge tone="warning">Result not known</Badge> : null}
        {e?.test ? <Badge tone="warning">TEST. Not a real e-invoice</Badge> : null}
      </div>

      {!settings?.enabled && !generated ? (
        <p className="text-label text-ink-muted">E-invoicing isn't switched on yet. {access.isAdmin ? "Set it up in Settings → E-invoice." : "Ask an Admin to set it up."}</p>
      ) : needed === false && !e ? (
        <p className="text-label text-ink-muted">No e-invoice for this sale: the buyer has no GSTIN (a B2C sale).</p>
      ) : (
        <div className="space-y-3">
          {/* Made: the IRN and the e-way bill. */}
          {generated || e?.status === "CANCELLED" ? (
            <dl className="grid gap-x-6 gap-y-1.5 text-label sm:grid-cols-[auto_1fr]">
              <dt className="text-ink-muted">IRN</dt>
              <dd className="num break-all text-ink">{e?.irn}</dd>
              <dt className="text-ink-muted">Ack. no / date</dt>
              <dd className="num text-ink">
                {e?.ackNo} · {e?.ackDate}
              </dd>
              {e?.ewb?.status === "GENERATED" ? (
                <>
                  <dt className="text-ink-muted">E-way bill</dt>
                  <dd className="num text-ink">
                    {e.ewb.ewbNo} {e.ewb.validTill ? `· valid till ${e.ewb.validTill}` : ""} {e.ewb.vehicleNo ? `· ${e.ewb.vehicleNo}` : "· vehicle to be added by the transporter"} {e.ewb.lrNo ? `· LR ${e.ewb.lrNo}` : ""}
                  </dd>
                </>
              ) : e?.ewb?.status === "CANCELLED" ? (
                <>
                  <dt className="text-ink-muted">E-way bill</dt>
                  <dd className="text-ink-muted">{e.ewb.ewbNo}. Cancelled</dd>
                </>
              ) : null}
              {e?.status === "CANCELLED" && e.cancel ? (
                <>
                  <dt className="text-ink-muted">Cancelled</dt>
                  <dd className="text-ink">
                    {e.cancel.reason} · by {e.cancel.by}
                    {e.cancel.at ? ` · ${e.cancel.at.toLocaleString("en-IN")}` : ""}
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}

          {e?.status === "UNKNOWN" || e?.status === "SENDING" ? (
            <Banner
              tone="warning"
              title={e.status === "SENDING" ? "Sending…" : "We don't know yet if the e-invoice was made"}
              action={
                <Button size="sm" icon={<RefreshCw />} loading={busy} onClick={() => void run(() => refreshEInvoice(sale.id))}>
                  Check status
                </Button>
              }
            >
              {e.error ?? "The answer didn't come back. Check status asks the portal; it never makes a second one."}
            </Banner>
          ) : null}

          {/* Not made yet (or failed): what to fix, the e-way bill details, and the button. */}
          {!generated && e?.status !== "CANCELLED" && canMake && !cancelled ? (
            <>
              {problems && problems.length ? (
                <Banner tone="warning" title="Fix these first">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Banner>
              ) : null}
              {e?.status === "FAILED" && e.error ? <Banner tone="danger" title="Not made">{e.error}</Banner> : null}
              <div role="radiogroup" aria-label="What to make" className="grid gap-2 sm:grid-cols-2">
                <Choice
                  selected={withEwb}
                  onSelect={() => setWithEwb(true)}
                  title="E-invoice + e-way bill"
                  note={needsEwb ? "For goods over ₹50,000" : "Only if you want one (not needed up to ₹50,000)"}
                  tag={needsEwb ? "Needed" : null}
                />
                <Choice
                  selected={!withEwb}
                  onSelect={() => setWithEwb(false)}
                  title="E-invoice only"
                  note={needsEwb ? "Make the e-way bill later, before the goods leave" : "Up to ₹50,000, no e-way bill needed"}
                  tag={needsEwb ? null : "Enough"}
                />
              </div>
              {withEwb ? <EwbFields value={ewb} onChange={setEwb} /> : null}
              <div className="flex items-center gap-2">
                <Button variant="primary" loading={busy} disabled={!problems || problems.length > 0} onClick={() => void run(() => makeEInvoice(sale.id, withEwb ? ewb : null))}>
                  {withEwb ? "Make e-invoice + e-way bill" : "Make e-invoice"}
                </Button>
                {!problems ? <Spinner /> : null}
                <span className="text-caption text-ink-muted">Total {formatINR(sale.totals.grandTotalPaise)}</span>
              </div>
            </>
          ) : null}

          {/* Made, without an e-way bill: make it now. */}
          {generated && ewbWanted && canMake ? (
            <div className="space-y-2 border-t border-line-row pt-3">
              <p className="flex items-center gap-1.5 text-label font-medium text-ink">
                <Truck className="size-4" aria-hidden /> E-way bill {needsEwb ? "(needed: more than ₹50,000)" : "(optional up to ₹50,000)"}
              </p>
              {e?.ewb?.status === "FAILED" && e.ewb.error ? <Banner tone="danger">{e.ewb.error}</Banner> : null}
              <EwbFields value={ewb} onChange={setEwb} />
              <Button loading={busy} onClick={() => void run(() => makeEwayBill(sale.id, ewb))}>
                Make e-way bill
              </Button>
            </div>
          ) : null}

          {generated && canCancel ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-line-row pt-3">
              {stillCancellable ? (
                <>
                  <span className="text-caption text-ink-muted">
                    <CircleCheck className="mr-1 inline size-3.5" aria-hidden />
                    Can be cancelled until {cancelUntil!.toLocaleString("en-IN")}. To change or cancel this invoice, cancel the e-invoice first.
                  </span>
                  {e?.ewb?.status === "GENERATED" && ewbCancelUntil && Date.now() < ewbCancelUntil.getTime() ? (
                    <Button size="sm" variant="ghost" onClick={() => setCancelling("ewb")}>
                      Cancel e-way bill only
                    </Button>
                  ) : null}
                  <Button size="sm" variant="danger" onClick={() => setCancelling("irn")}>
                    Cancel e-invoice
                  </Button>
                </>
              ) : (
                <span className="text-caption text-ink-muted">The 24 hours to cancel have passed. A correction now needs a credit note. Ask your CA.</span>
              )}
            </div>
          ) : null}
          {error ? <FormError>{error}</FormError> : null}
        </div>
      )}
      {cancelling ? <CancelDialog sale={sale} only={cancelling} onClose={() => setCancelling(null)} /> : null}
    </section>
  );
}

/** One of the "what to make" options: a card that works like a radio button. */
function Choice({ selected, onSelect, title, note, tag }: { selected: boolean; onSelect: () => void; title: string; note: string; tag: string | null }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={clsx(
        "flex items-start gap-2.5 rounded-control border px-3 py-2.5 text-left transition-colors",
        selected ? "border-accent bg-accent-50 ring-1 ring-accent" : "border-line-strong bg-surface hover:border-ink-faint",
      )}
    >
      <span className={clsx("mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border", selected ? "border-accent" : "border-line-strong")} aria-hidden>
        {selected ? <span className="size-2 rounded-full bg-accent" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-body font-medium text-ink">
          {title}
          {tag ? <Badge tone={tag === "Needed" ? "warning" : "neutral"}>{tag}</Badge> : null}
        </span>
        <span className="mt-0.5 block text-caption text-ink-muted">{note}</span>
      </span>
    </button>
  );
}

function EwbFields({ value, onChange }: { value: EwbDetails; onChange: (v: EwbDetails) => void }) {
  const set = (k: keyof EwbDetails) => (ev: { target: { value: string } }) => onChange({ ...value, [k]: ev.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Vehicle number" htmlFor="ewb-vehicle" help="Or leave empty and give the transporter's ID; they add the vehicle.">
        <Input id="ewb-vehicle" value={value.vehicleNo} onChange={set("vehicleNo")} placeholder="HR45AB1234" maxLength={15} />
      </Field>
      <Field label="Transporter ID (GSTIN / TRANSIN)" htmlFor="ewb-transid" optional>
        <Input id="ewb-transid" value={value.transporterId} onChange={set("transporterId")} placeholder="15 characters" maxLength={15} />
      </Field>
      <Field label="Transporter name" htmlFor="ewb-transname" optional>
        <Input id="ewb-transname" value={value.transporterName} onChange={set("transporterName")} maxLength={100} />
      </Field>
      <Field label="Distance (km)" htmlFor="ewb-km" help="Empty or 0 = worked out from the PIN codes.">
        <Input id="ewb-km" value={value.distanceKm} onChange={set("distanceKm")} inputMode="numeric" placeholder="0" className="num" />
      </Field>
      <Field label="LR / GR number" htmlFor="ewb-lr" optional help="The transporter's lorry receipt, if you have it.">
        <Input id="ewb-lr" value={value.lrNo} onChange={set("lrNo")} placeholder="e.g. 077" maxLength={15} />
      </Field>
      <Field label="LR date" htmlFor="ewb-lrdate" optional>
        <Input id="ewb-lrdate" type="date" value={value.lrDate} onChange={set("lrDate")} disabled={!value.lrNo.trim()} />
      </Field>
    </div>
  );
}

function CancelDialog({ sale, only, onClose }: { sale: SaleRow; only: "irn" | "ewb"; onClose: () => void }) {
  const [reason, setReason] = useState<CancelReason>("2");
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await cancelEInvoice(sale.id, reason, remark, only === "ewb");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={only === "ewb" ? `Cancel the e-way bill of ${sale.invoiceNo}` : `Cancel the e-invoice of ${sale.invoiceNo}`}
      onClose={onClose}
      busy={busy}
      danger
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void go()}>
            {only === "ewb" ? "Cancel e-way bill" : "Cancel e-invoice"}
          </Button>
        </>
      }
    >
      <p className="text-label text-ink-muted">
        {only === "ewb"
          ? "The e-way bill is cancelled on the portal. The e-invoice stays."
          : "The e-way bill (if any) and then the e-invoice are cancelled on the portal. This invoice number can never get another e-invoice: afterwards, cancel or change the invoice here (a change gets a new number)."}
      </p>
      <Field label="Reason" htmlFor="ein-cancel-reason">
        <Select id="ein-cancel-reason" value={reason} onChange={(ev) => setReason(ev.target.value as CancelReason)}>
          {CANCEL_REASONS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Remark" htmlFor="ein-cancel-remark" optional>
        <Input id="ein-cancel-remark" value={remark} onChange={(ev) => setRemark(ev.target.value)} maxLength={100} />
      </Field>
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}
