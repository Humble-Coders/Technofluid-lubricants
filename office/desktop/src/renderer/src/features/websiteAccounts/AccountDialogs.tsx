import { useMemo, useState } from "react";
import {
  DISTRIBUTOR_SEGMENTS,
  SEGMENT_HELP,
  checkAccountDetails,
  mobileOf,
  parsePincodes,
  pincodeOverlaps,
  type AccountDetails,
  type DetailErrors,
  type DistributorSegment,
} from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, Input, Select, Textarea } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useEntities } from "@/hooks/useEntities";
import {
  addDealer,
  addDistributor,
  addSalesperson,
  updateDealer,
  updateDistributor,
  updateSalesperson,
  type Salesperson,
  type WebsiteDealer,
  type WebsiteDistributor,
} from "@/services/websiteAccountService";
import { AccountStatusBadge, ApproveDialog, ConfirmRemove, DetailsFields, EMPTY_DETAILS, LoginMessage, PasswordField, passwordOk, suggestPassword, useAccountActions } from "./parts";

const detailsOf = (a: AccountDetails): AccountDetails => ({ name: a.name, phone: a.phone, email: a.email, gstNumber: a.gstNumber, address: a.address, pincode: a.pincode });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Footer buttons on the left: Approve / Switch off / Switch on, and Remove. */
function LifecycleButtons({
  status,
  isActive,
  busy,
  onApprove,
  onSetActive,
  onRemove,
}: {
  status: "pending" | "approved";
  isActive: boolean;
  busy: boolean;
  onApprove?: () => void;
  onSetActive: (active: boolean) => void;
  onRemove: () => void;
}) {
  return (
    <div className="mr-auto flex gap-2">
      {status === "pending" && onApprove ? (
        <Button variant="secondary" onClick={onApprove} disabled={busy}>
          Approve…
        </Button>
      ) : status === "approved" ? (
        isActive ? (
          <Button variant="ghost" className="text-danger" onClick={() => onSetActive(false)} disabled={busy} title="They can't sign in until it's switched back on">
            Switch off login
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => onSetActive(true)} loading={busy}>
            Switch login back on
          </Button>
        )
      ) : null}
      <Button variant="ghost" className="text-danger" onClick={onRemove} disabled={busy}>
        Remove
      </Button>
    </div>
  );
}

/* ─── Distributor ─────────────────────────────────────────────────────────────── */

export function DistributorDialog({
  distributor,
  all,
  addedBy,
  onClose,
}: {
  distributor: WebsiteDistributor | null;
  all: WebsiteDistributor[];
  addedBy: (uid: string, selfId: string) => string;
  onClose: () => void;
}) {
  const { user } = useStaff();
  const entities = useEntities();
  const creating = !distributor;
  const start = useMemo(() => (distributor ? detailsOf(distributor) : EMPTY_DETAILS), [distributor]);
  const [details, setDetails] = useState<AccountDetails>(start);
  const [segment, setSegment] = useState<DistributorSegment | "">(distributor?.segment ?? "");
  const [pinText, setPinText] = useState((distributor?.servicePincodes ?? []).join(", "));
  const [errors, setErrors] = useState<DetailErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const actions = useAccountActions("distributor", distributor?.id ?? null, onClose);

  const pins = parsePincodes(pinText);
  const overlaps = pincodeOverlaps(distributor?.id ?? null, pins.pincodes, all);
  const changed = creating || !same(details, start) || (segment || null) !== distributor.segment || !same(pins.pincodes, distributor.servicePincodes);
  const customer = distributor && entities.status === "ready" ? entities.data.find((e) => e.distributorId === distributor.id) ?? null : null;

  const save = async () => {
    const r = checkAccountDetails(details, start.gstNumber);
    if (!r.ok) return setErrors(r.errors);
    if (pins.bad.length) return setError(`These aren't PIN codes: ${pins.bad.slice(0, 5).join(", ")}.`);
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) await addDistributor(r.value, segment || null, pins.pincodes, { uid: user.uid });
      else await updateDistributor(distributor, r.value, segment || null, pins.pincodes);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (approving && distributor) {
    return <ApproveDialog kind="distributor" id={distributor.id} name={distributor.name} phone={distributor.phone} ownLogin={distributor.ownLogin} onClose={onClose} />;
  }
  if (removing && distributor) {
    return <ConfirmRemove name={distributor.name} what="distributor" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "Add distributor" : distributor.name}
      subtitle={creating ? "Starts waiting for approval. Approving makes their login." : `Added by ${addedBy(distributor.createdBy, distributor.id)}`}
      onClose={onClose}
      busy={busy || actions.busy}
      size="lg"
      footer={
        <>
          {distributor ? (
            <LifecycleButtons status={distributor.status} isActive={distributor.isActive} busy={busy || actions.busy} onApprove={() => setApproving(true)} onSetActive={(a) => void actions.setActive(a)} onRemove={() => setRemoving(true)} />
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
            {creating ? "Add distributor" : "Save"}
          </Button>
        </>
      }
    >
      {distributor ? (
        <div className="flex flex-wrap items-center gap-2 text-label text-ink-muted">
          <AccountStatusBadge status={distributor.status} isActive={distributor.isActive} />
          {distributor.status === "approved" ? (
            customer ? (
              <span>In accounts as customer “{customer.name}”.</span>
            ) : (
              <span>Not a customer in accounts yet: Customers & suppliers → ⋯ → Import website distributors.</span>
            )
          ) : null}
        </div>
      ) : null}

      <DetailsFields value={details} onChange={setDetails} errors={errors} emailLocked={distributor?.status === "approved"} idPrefix="dist" />

      <Field label="Products they see" htmlFor="dist-segment" help={segment ? SEGMENT_HELP[segment] : "Not set yet"}>
        <Select id="dist-segment" value={segment} onChange={(e) => setSegment(e.target.value as DistributorSegment | "")}>
          <option value="">Not set</option>
          {DISTRIBUTOR_SEGMENTS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="PIN codes they cover"
        htmlFor="dist-pins"
        optional
        help={`${pins.pincodes.length} PIN code${pins.pincodes.length === 1 ? "" : "s"}. Separate with commas or spaces. Enquiries from these areas will go to this distributor.`}
        error={pins.bad.length ? `Not PIN codes: ${pins.bad.slice(0, 5).join(", ")}${pins.bad.length > 5 ? "…" : ""}` : undefined}
      >
        <Textarea id="dist-pins" value={pinText} onChange={(e) => setPinText(e.target.value)} rows={3} className="num" spellCheck={false} invalid={pins.bad.length > 0} />
      </Field>
      {overlaps.length ? (
        <Banner tone="warning" title="Another distributor covers some of these PIN codes">
          {overlaps.slice(0, 5).map((o) => (
            <span key={o.id} className="block">
              {o.name}: {o.shared.slice(0, 8).join(", ")}
              {o.shared.length > 8 ? ` and ${o.shared.length - 8} more` : ""}
            </span>
          ))}
          <span className="mt-1 block">You can still save. Both will get enquiries from those areas.</span>
        </Banner>
      ) : null}

      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
    </Dialog>
  );
}

/* ─── Dealer ──────────────────────────────────────────────────────────────────── */

export function DealerDialog({ dealer, distributors, addedBy, onClose }: { dealer: WebsiteDealer | null; distributors: WebsiteDistributor[]; addedBy: (uid: string, selfId: string) => string; onClose: () => void }) {
  const { user } = useStaff();
  const creating = !dealer;
  const start = useMemo(() => (dealer ? detailsOf(dealer) : EMPTY_DETAILS), [dealer]);
  const [details, setDetails] = useState<AccountDetails>(start);
  const [distributorId, setDistributorId] = useState(dealer?.distributorId ?? "");
  const [errors, setErrors] = useState<DetailErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const actions = useAccountActions("dealer", dealer?.id ?? null, onClose);

  const distributor = distributors.find((d) => d.id === (dealer?.distributorId ?? distributorId)) ?? null;
  const changed = creating || !same(details, start);

  const save = async () => {
    const r = checkAccountDetails(details, start.gstNumber);
    if (!r.ok) return setErrors(r.errors);
    if (creating && !distributor) return setError("Choose the distributor this dealer buys from.");
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) await addDealer(r.value, distributor!, { uid: user.uid });
      else await updateDealer(dealer, r.value);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (approving && dealer) {
    const blocked = !distributor ? "This dealer's distributor doesn't exist any more." : distributor.status !== "approved" ? `Approve the distributor ${distributor.name} first.` : null;
    return <ApproveDialog kind="dealer" id={dealer.id} name={dealer.name} phone={dealer.phone} ownLogin={false} blocked={blocked} onClose={onClose} />;
  }
  if (removing && dealer) {
    return <ConfirmRemove name={dealer.name} what="dealer" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "Add dealer" : dealer.name}
      subtitle={creating ? "Starts waiting for approval. Approving makes their login." : `Buys from ${dealer.distributorName} · added by ${addedBy(dealer.createdBy, dealer.id)}`}
      onClose={onClose}
      busy={busy || actions.busy}
      size="lg"
      footer={
        <>
          {dealer ? (
            <LifecycleButtons status={dealer.status} isActive={dealer.isActive} busy={busy || actions.busy} onApprove={() => setApproving(true)} onSetActive={(a) => void actions.setActive(a)} onRemove={() => setRemoving(true)} />
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
            {creating ? "Add dealer" : "Save"}
          </Button>
        </>
      }
    >
      {dealer ? (
        <div className="flex flex-wrap items-center gap-2">
          <AccountStatusBadge status={dealer.status} isActive={dealer.isActive} />
        </div>
      ) : (
        <Field label="Distributor" htmlFor="dealer-dist" help="The dealer sends their orders to this distributor, who must approve them.">
          <Select id="dealer-dist" value={distributorId} onChange={(e) => setDistributorId(e.target.value)}>
            <option value="">Choose…</option>
            {distributors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
                {d.status === "pending" ? " (waiting for approval)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <DetailsFields value={details} onChange={setDetails} errors={errors} emailLocked={dealer?.status === "approved"} idPrefix="dealer" />
      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
    </Dialog>
  );
}

/* ─── Salesperson ─────────────────────────────────────────────────────────────── */

export function SalespersonDialog({ person, distributorCount, onClose }: { person: Salesperson | null; distributorCount: number; onClose: () => void }) {
  const creating = !person;
  const [name, setName] = useState(person?.name ?? "");
  const [phone, setPhone] = useState(person?.phone ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(suggestPassword);
  const [errors, setErrors] = useState<DetailErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; phone: string; email: string; password: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const actions = useAccountActions("salesperson", person?.id ?? null, onClose);
  const changed = creating || name.trim() !== person.name || (mobileOf(phone) ?? phone) !== person.phone;

  const save = async () => {
    // Editing never changes the email (their login ID), so only a new one is checked.
    const r = checkAccountDetails({ name, phone, email: creating ? email : "unchanged@login.id", gstNumber: "", address: "", pincode: "" });
    if (!r.ok) return setErrors(r.errors);
    if (creating && !passwordOk(password)) return setError("The password needs at least 8 characters and no spaces.");
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await addSalesperson({ name: r.value.name, email: r.value.email, phone: r.value.phone, password });
        setCreated({ name: r.value.name, phone: r.value.phone, email: r.value.email, password });
        setBusy(false);
      } else {
        await updateSalesperson(person.id, { name: r.value.name, phone: r.value.phone });
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Dialog title="Salesperson added" subtitle="Send the login on WhatsApp" onClose={onClose} size="md" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <LoginMessage name={created.name} phone={created.phone} loginId={created.email} password={created.password} />
      </Dialog>
    );
  }
  if (removing && person) {
    return <ConfirmRemove name={person.name} what="salesperson" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "Add salesperson" : person.name}
      subtitle={creating ? "Their login is made straight away." : `${person.email} · ${distributorCount} distributor${distributorCount === 1 ? "" : "s"} added`}
      onClose={onClose}
      busy={busy || actions.busy}
      size="lg"
      footer={
        <>
          {person ? <LifecycleButtons status="approved" isActive={person.isActive} busy={busy || actions.busy} onSetActive={(a) => void actions.setActive(a)} onRemove={() => setRemoving(true)} /> : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
            {creating ? "Add salesperson" : "Save"}
          </Button>
        </>
      }
    >
      {person ? <AccountStatusBadge status="approved" isActive={person.isActive} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="sp-name" error={errors.name}>
          <Input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} invalid={Boolean(errors.name)} />
        </Field>
        <Field label="Mobile" htmlFor="sp-phone" error={errors.phone}>
          <Input id="sp-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={16} leading={<span className="text-label text-ink-muted">+91</span>} invalid={Boolean(errors.phone)} />
        </Field>
        {creating ? (
          <>
            <Field label="Email" htmlFor="sp-email" error={errors.email} help="Their login ID. It can't change later.">
              <Input id="sp-email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" spellCheck={false} invalid={Boolean(errors.email)} />
            </Field>
            <PasswordField id="sp-password" value={password} onChange={setPassword} help="Suggested; you can change it." />
          </>
        ) : null}
      </div>
      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
    </Dialog>
  );
}
