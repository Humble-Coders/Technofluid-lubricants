import { useMemo, useState } from "react";
import { checkAccountDetails, mobileOf, type AccountDetails, type DetailErrors } from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, Input, Select, Textarea } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useEntities } from "@/hooks/useEntities";
import { useDraft } from "@/lib/drafts";
import {
  addDealer,
  addDistributor,
  addSalesperson,
  approveWebsiteAccount,
  updateDealer,
  updateDistributor,
  updateSalesperson,
  titleCase,
  type ApprovedCustomer,
  type Salesperson,
  type WebsiteDealer,
  type WebsiteDistributor,
} from "@/services/websiteAccountService";
import { DistributorForm, checkDistributorForm, initialDistributorForm, useProductNames, type DistributorFormErrors, type DistributorFormState } from "./DistributorForm";
import { AccountStatusBadge, ApproveDialog, ConfirmRemove, CustomerNote, DetailsFields, EMPTY_DETAILS, LoginMessage, PasswordField, passwordOk, suggestPassword, useAccountActions } from "./parts";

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

/** Add or change a distributor: the website's four steps. After adding, approving opens straight away. */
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
  const productNames = useProductNames();
  const creating = !distributor;
  const start = useMemo(() => initialDistributorForm(distributor), [distributor]);
  const [form, setForm] = useState<DistributorFormState>(start);
  const [errors, setErrors] = useState<DistributorFormErrors>({});
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<{ id: string; name: string; phone: string; ownLogin: boolean } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [password, setPassword] = useState(suggestPassword);
  // Created and approved in one go: the WhatsApp message and the customer it's linked to.
  const [created, setCreated] = useState<{ name: string; phone: string; loginId: string; password: string; customer: ApprovedCustomer | null } | null>(null);
  // Unsaved work is remembered when leaving the screen (3 Jan 2027). The password isn't kept.
  const draft = useDraft(`websiteDistributor:${distributor?.id ?? "new"}`, { form }, { what: "distributor", restore: (d) => setForm(d.form) });
  const close = () => {
    draft.clear();
    onClose();
  };
  const actions = useAccountActions("distributor", distributor?.id ?? null, close);
  const changed = creating || !same(form, start);
  const customer = distributor && entities.status === "ready" ? entities.data.find((e) => e.distributorId === distributor.id) ?? null : null;

  const save = async () => {
    const r = checkDistributorForm(form, productNames, start.details.gstNumber);
    if (!r.ok) {
      setErrors(r.errors);
      setError("Some details need fixing (marked in red).");
      return;
    }
    if (creating && !passwordOk(password)) {
      setErrors({});
      setError("Choose a password of at least 8 characters, no spaces.");
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        const id = await addDistributor(r.value, { uid: user.uid });
        draft.clear();
        const name = titleCase(r.value.details.name);
        try {
          // The password was set here, so approve at once (login made, customer linked).
          const a = await approveWebsiteAccount("distributor", id, password);
          setCreated({ name, phone: r.value.details.phone, loginId: a.loginId, password, customer: a.customer ?? null });
        } catch {
          // Saved but not approved (e.g. the email already has a login): finish in the approve step.
          setApproving({ id, name, phone: r.value.details.phone, ownLogin: false });
        }
        setBusy(false);
      } else {
        await updateDistributor(distributor, r.value);
        close();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Dialog title="Distributor created" subtitle="Send the login on WhatsApp" onClose={close} size="md" footer={<Button variant="primary" onClick={close}>Done</Button>}>
        <div className="space-y-3">
          <LoginMessage name={created.name} phone={created.phone} loginId={created.loginId} password={created.password} />
          <CustomerNote customer={created.customer} />
        </div>
      </Dialog>
    );
  }
  if (approving) return <ApproveDialog kind="distributor" id={approving.id} name={approving.name} phone={approving.phone} ownLogin={approving.ownLogin} onClose={close} />;
  if (removing && distributor) {
    return <ConfirmRemove name={distributor.name} what="distributor" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "Create Distributor" : distributor.name}
      subtitle={creating ? "New distributor account. Set their password here; creating approves them." : `Added by ${addedBy(distributor.createdBy, distributor.id)}`}
      onClose={close}
      busy={busy || actions.busy}
      size="lg"
      footer={
        <>
          {distributor ? (
            <LifecycleButtons
              status={distributor.status}
              isActive={distributor.isActive}
              busy={busy || actions.busy}
              onApprove={() => setApproving({ id: distributor.id, name: distributor.name, phone: distributor.phone, ownLogin: distributor.ownLogin })}
              onSetActive={(a) => void actions.setActive(a)}
              onRemove={() => setRemoving(true)}
            />
          ) : null}
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed || conflict} title={conflict ? "Another distributor already covers this territory" : changed ? undefined : "Nothing changed yet"}>
            {creating ? "Create Distributor" : "Save"}
          </Button>
        </>
      }
    >
      <div ref={draft.ref} className="contents">
      {draft.notice}
      {distributor ? (
        <div className="flex flex-wrap items-center gap-2 text-label text-ink-muted">
          <AccountStatusBadge status={distributor.status} isActive={distributor.isActive} />
          {distributor.status === "approved" ? (
            customer ? <span>In accounts as customer “{customer.name}”.</span> : <span>Not a customer in accounts yet: Customers & suppliers → ⋯ → Import website distributors.</span>
          ) : null}
        </div>
      ) : null}
      <DistributorForm form={form} onChange={setForm} errors={errors} distributor={distributor} others={all} onConflict={setConflict} password={creating ? { value: password, onChange: setPassword } : undefined} />
      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
      </div>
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
  // Unsaved work is remembered when leaving the screen (3 Jan 2027).
  const draft = useDraft(
    `websiteDealer:${dealer?.id ?? "new"}`,
    { details, distributorId },
    {
      what: "dealer",
      restore: (d) => {
        setDetails(d.details);
        setDistributorId(d.distributorId);
      },
    },
  );
  const close = () => {
    draft.clear();
    onClose();
  };
  const actions = useAccountActions("dealer", dealer?.id ?? null, close);

  const distributor = distributors.find((d) => d.id === (dealer?.distributorId ?? distributorId)) ?? null;
  const changed = creating || !same(details, start);
  // As on the website: the first thing still wrong shows beside the buttons, and saving waits for it.
  const check = checkAccountDetails(details, start.gstNumber);
  const problem = !details.name.trim()
    ? "Type the dealer's name."
    : !check.ok
      ? (check.errors.phone ?? check.errors.email ?? check.errors.gstNumber ?? check.errors.pincode ?? check.errors.address ?? check.errors.name ?? null)
      : creating && !distributor
        ? "Choose the distributor."
        : null;
  // Shown while typing, as on the website: a filled email that isn't valid, a full GSTIN or PIN that isn't.
  const liveErrors: DetailErrors = check.ok
    ? {}
    : {
        email: details.email.trim() ? check.errors.email : undefined,
        gstNumber: details.gstNumber.trim().length === 15 ? check.errors.gstNumber : undefined,
        pincode: details.pincode.length === 6 ? check.errors.pincode : undefined,
      };

  const save = async () => {
    const r = checkAccountDetails(details, start.gstNumber);
    if (!r.ok) return setErrors(r.errors);
    if (creating && !distributor) return setError("Choose the distributor.");
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) await addDealer(r.value, distributor!, { uid: user.uid });
      else await updateDealer(dealer, r.value);
      close();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setError(/permission|only an admin/i.test(msg) ? (creating ? "You can't add a dealer under this distributor." : "You can't edit this dealer.") : creating ? "Couldn't add the dealer. Please try again." : "Couldn't save the changes. Please try again.");
      setBusy(false);
    }
  };

  if (approving && dealer) {
    const blocked = !distributor ? "This dealer's distributor doesn't exist any more." : distributor.status !== "approved" ? `Approve the distributor ${distributor.name} first.` : null;
    return <ApproveDialog kind="dealer" id={dealer.id} name={dealer.name} phone={dealer.phone} ownLogin={false} blocked={blocked} onClose={close} />;
  }
  if (removing && dealer) {
    return <ConfirmRemove name={dealer.name} what="dealer" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "New dealer" : `Edit ${dealer.name}`}
      subtitle={creating ? "New dealers wait for an Admin's approval before they can log in." : `Buys from ${dealer.distributorName} · added by ${addedBy(dealer.createdBy, dealer.id)}`}
      onClose={close}
      busy={busy || actions.busy}
      size="lg"
      footer={
        <>
          {dealer ? (
            <LifecycleButtons status={dealer.status} isActive={dealer.isActive} busy={busy || actions.busy} onApprove={() => setApproving(true)} onSetActive={(a) => void actions.setActive(a)} onRemove={() => setRemoving(true)} />
          ) : null}
          {problem ? <span className="mr-auto text-caption text-ink-subtle">{problem}</span> : !creating && !changed ? <span className="mr-auto text-caption text-ink-subtle">Nothing changed yet.</span> : null}
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={Boolean(problem) || !changed}>
            {creating ? "Add dealer" : "Save changes"}
          </Button>
        </>
      }
    >
      <div ref={draft.ref} className="contents">
      {draft.notice}
      {dealer ? (
        <div className="flex flex-wrap items-center gap-2">
          <AccountStatusBadge status={dealer.status} isActive={dealer.isActive} />
        </div>
      ) : null}
      <DetailsFields value={details} onChange={setDetails} errors={{ ...liveErrors, ...errors }} emailLocked={dealer?.status === "approved"} idPrefix="dealer" nameLabel="Dealer name" />
      {creating ? (
        <Field label="Distributor" htmlFor="dealer-dist">
          <Select id="dealer-dist" value={distributorId} onChange={(e) => setDistributorId(e.target.value)}>
            <option value="">{distributors.some((d) => d.status === "approved") ? "Choose the distributor…" : "No approved distributors yet"}</option>
            {/* As on the website: only approved distributors take new dealers. */}
            {distributors
              .filter((d) => d.status === "approved")
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </Select>
        </Field>
      ) : null}
      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
      </div>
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
  // Unsaved work is remembered when leaving the screen (3 Jan 2027). The password isn't kept.
  const draft = useDraft(
    `salesperson:${person?.id ?? "new"}`,
    { name, phone, email },
    {
      what: "salesperson",
      restore: (d) => {
        setName(d.name);
        setPhone(d.phone);
        setEmail(d.email);
      },
    },
  );
  const close = () => {
    draft.clear();
    onClose();
  };
  const actions = useAccountActions("salesperson", person?.id ?? null, close);
  const changed = creating || name.trim() !== person.name || (mobileOf(phone) ?? phone) !== person.phone;

  const save = async () => {
    // Editing never changes the email (their login ID), so only a new one is checked.
    const r = checkAccountDetails({ name, phone, email: creating ? email : "unchanged@login.id", gstNumber: "", address: "", pincode: "" });
    const errs: DetailErrors = r.ok ? {} : { ...r.errors };
    if (!name.trim()) errs.name = "Name is required.";
    if (!phone.trim()) errs.phone = "Mobile number is required.";
    if (Object.keys(errs).length || !r.ok) return setErrors(errs);
    if (creating && !passwordOk(password)) return setError("Choose a password of at least 8 characters, no spaces.");
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await addSalesperson({ name: r.value.name, email: r.value.email, phone: r.value.phone, password });
        draft.clear();
        setCreated({ name: r.value.name, phone: r.value.phone, email: r.value.email, password });
        setBusy(false);
      } else {
        await updateSalesperson(person.id, { name: r.value.name, phone: r.value.phone });
        close();
      }
    } catch (e) {
      // Shown, never swallowed (the website's form closes silently on a failure).
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Dialog title="Salesperson created" subtitle="Send the login on WhatsApp" onClose={close} size="md" footer={<Button variant="primary" onClick={close}>Done</Button>}>
        <LoginMessage name={created.name} phone={created.phone} loginId={created.email} password={created.password} />
      </Dialog>
    );
  }
  if (removing && person) {
    return <ConfirmRemove name={person.name} what="salesperson" busy={actions.busy} error={actions.error} onConfirm={() => void actions.remove()} onClose={() => setRemoving(false)} />;
  }

  return (
    <Dialog
      title={creating ? "Create Salesperson" : person.name}
      subtitle={creating ? "Set their password here; you get a message to send them on WhatsApp." : `${person.email} · ${distributorCount} distributor${distributorCount === 1 ? "" : "s"} added`}
      onClose={close}
      busy={busy || actions.busy}
      size="md"
      footer={
        <>
          {person ? <LifecycleButtons status="approved" isActive={person.isActive} busy={busy || actions.busy} onSetActive={(a) => void actions.setActive(a)} onRemove={() => setRemoving(true)} /> : null}
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
            {creating ? (busy ? "Creating..." : "Create") : "Save"}
          </Button>
        </>
      }
    >
      <div ref={draft.ref} className="contents">
      {draft.notice}
      {person ? <AccountStatusBadge status="approved" isActive={person.isActive} /> : null}
      <Field label="Name" htmlFor="sp-name" error={errors.name}>
        <Input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter salesperson name" maxLength={120} invalid={Boolean(errors.name)} />
      </Field>
      <Field label="Mobile number" htmlFor="sp-phone" error={errors.phone}>
        <Input id="sp-phone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="98765 43210" inputMode="numeric" leading={<span className="text-label text-ink-muted">+91</span>} leadingWide invalid={Boolean(errors.phone)} />
      </Field>
      {creating ? (
        <Field label="Email" htmlFor="sp-email" error={errors.email}>
          <Input id="sp-email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" type="email" autoComplete="off" spellCheck={false} invalid={Boolean(errors.email)} />
        </Field>
      ) : null}
      {creating ? <PasswordField id="sp-password" value={password} onChange={setPassword} help="A strong password is suggested; you can type your own. They sign in on the website with their email and this password." /> : null}
      {error || actions.error ? <FormError>{error ?? actions.error}</FormError> : null}
      </div>
    </Dialog>
  );
}
