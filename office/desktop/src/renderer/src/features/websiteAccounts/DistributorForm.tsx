import clsx from "clsx";
import { Building2, Check, ChevronDown, Factory, Layers, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { City, State } from "country-state-city";
import {
  checkAccountDetails,
  isValidEmail,
  mobileOf,
  parsePincodes,
  pincodeOverlaps,
  type AccountDetails,
  type DetailErrors,
  type DistributorSegment,
} from "@technofluid/core";
import { Badge, Banner, Field, Input, Spinner, Textarea } from "@/components/ui";
import { SearchPicker } from "@/features/sales/SearchPicker";
import { PasswordField } from "./parts";
import { useProducts } from "@/hooks/useProducts";
import { checkCoverageConflict, lookupGstin, titleCase, type AssignedProduct, type DistributorInput, type GstMatch, type WebsiteDistributor } from "@/services/websiteAccountService";

const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const TYPES: { key: DistributorSegment; label: string; help: string; icon: ReactNode }[] = [
  { key: "Automotive", label: "Automotive", help: "Lubricants for vehicles, engines & transport", icon: <Building2 /> },
  { key: "Industrial", label: "Industrial", help: "Lubricants for machinery, equipment & manufacturing", icon: <Factory /> },
  { key: "Combined", label: "Combined", help: "Both automotive and industrial distribution", icon: <Layers /> },
];

/** Products by type, as on the website: Automotive / Industrial see their own and "Both"; Combined sees all. */
const fitsType = (segment: string | null, type: DistributorSegment) => type === "Combined" || segment === type || segment === "Both";

export interface DistributorFormState {
  details: AccountDetails;
  segment: DistributorSegment | null;
  state: string;
  cities: string[];
  productIds: string[];
  pinText: string;
  linkedFirmId: string | null;
}

export const initialDistributorForm = (d: WebsiteDistributor | null): DistributorFormState => ({
  details: d ? { name: d.name, phone: d.phone, email: d.email, gstNumber: d.gstNumber, address: d.address, pincode: d.pincode } : { name: "", phone: "", email: "", gstNumber: "", address: "", pincode: "" },
  segment: d?.segment ?? null,
  state: d?.territory?.states[0] ?? "",
  cities: d?.territory?.cities ?? [],
  productIds: d?.assignedProducts.map((a) => a.productId) ?? [],
  pinText: (d?.servicePincodes ?? []).join(", "),
  linkedFirmId: d?.linkedFirmId ?? null,
});

export type DistributorFormErrors = DetailErrors & { segment?: string; state?: string; cities?: string; products?: string; pins?: string };

/** Checks the form as the website does; returns the input to save, or the errors to show. */
export function checkDistributorForm(f: DistributorFormState, productNames: Map<string, AssignedProduct>, savedGstin?: string): { ok: true; value: DistributorInput } | { ok: false; errors: DistributorFormErrors } {
  const r = checkAccountDetails(f.details, savedGstin);
  const errors: DistributorFormErrors = r.ok ? {} : { ...r.errors };
  if (!f.details.name.trim()) errors.name = "Firm name is required.";
  if (!f.details.phone.trim()) errors.phone = "Mobile number is required.";
  else if (!mobileOf(f.details.phone)) errors.phone = "Enter a 10-digit mobile number (starting 6, 7, 8 or 9).";
  if (!f.details.email.trim()) errors.email = "Email is required.";
  else if (!isValidEmail(f.details.email)) errors.email = "Enter a valid email, like name@company.com.";
  if (!f.segment) errors.segment = "Select a distributor type.";
  if (!f.state) errors.state = "Select a state.";
  else if (!f.cities.length) errors.cities = "Select a city.";
  // Products are optional (30 Dec 2026): none chosen = every product of their type.
  const pins = parsePincodes(f.pinText);
  if (pins.bad.length) errors.pins = `Not PIN codes: ${pins.bad.slice(0, 5).join(", ")}`;
  if (Object.keys(errors).length || !r.ok) return { ok: false, errors };
  return {
    ok: true,
    value: {
      details: r.value,
      segment: f.segment,
      servicePincodes: pins.pincodes,
      territory: { states: [f.state], districts: [], cities: f.cities },
      assignedProducts: f.productIds.map((id) => productNames.get(id)).filter((p): p is AssignedProduct => Boolean(p)),
      linkedFirmId: f.linkedFirmId,
    },
  };
}

/** One numbered step of the form (as on the website). */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="rounded-sheet border border-line p-4">
      <h3 className="mb-4 flex items-center gap-2.5 text-title font-semibold text-ink">
        <span className="flex size-6 items-center justify-center rounded-full bg-accent text-caption font-semibold text-white">{n}</span>
        {title}
      </h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** The distributor form: the website's four steps (identity, account, type, coverage) plus the PIN codes covered. */
export function DistributorForm({
  form,
  onChange,
  errors,
  distributor,
  others,
  onConflict,
  password,
}: {
  form: DistributorFormState;
  onChange: (f: DistributorFormState) => void;
  errors: DistributorFormErrors;
  distributor: WebsiteDistributor | null;
  others: WebsiteDistributor[];
  onConflict: (conflict: boolean) => void;
  /** Creating: the password box (the account is approved with it straight away). */
  password?: { value: string; onChange: (v: string) => void };
}) {
  const products = useProducts({ withPrices: false });
  const set = (patch: Partial<DistributorFormState>) => onChange({ ...form, ...patch });
  const setDetail = (k: keyof AccountDetails, v: string) => onChange({ ...form, details: { ...form.details, [k]: v } });
  const emailLocked = distributor?.status === "approved";

  // ── GST lookup (firms → distributors → GST registry), as on the website. ──
  const [lookup, setLookup] = useState<{ state: "idle" | "checking" | "found" | "none" | "error"; match?: GstMatch; message?: string }>({ state: "idle" });
  const gst = form.details.gstNumber.trim().toUpperCase();
  useEffect(() => {
    if (gst.length !== 15 || !GSTIN_SHAPE.test(gst) || gst === distributor?.gstNumber) {
      setLookup({ state: "idle" });
      return;
    }
    let live = true;
    setLookup({ state: "checking" });
    const t = setTimeout(() => {
      lookupGstin(gst)
        .then((m) => {
          if (!live) return;
          setLookup(m ? { state: "found", match: m } : { state: "none" });
          // A registry match fills the state by itself (website behaviour).
          if (m?.source === "registry" && m.state) {
            const st = State.getStatesOfCountry("IN").find((s) => s.name.toLowerCase() === m.state!.toLowerCase());
            if (st && !form.state) onChange({ ...form, state: st.name, cities: [] });
          }
        })
        .catch((e: unknown) => live && setLookup({ state: "error", message: e instanceof Error ? e.message : String(e) }));
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a new GSTIN only
  }, [gst]);

  // ── Coverage: states and cities of India; products by type. ──
  const states = useMemo(() => State.getStatesOfCountry("IN").sort((a, b) => a.name.localeCompare(b.name)), []);
  const stateIso = states.find((s) => s.name === form.state)?.isoCode ?? null;
  const cities = useMemo(() => (stateIso ? City.getCitiesOfState("IN", stateIso).map((c) => c.name).sort((a, b) => a.localeCompare(b)) : []), [stateIso]);
  const productGroups = useMemo(() => {
    const list = products.status === "ready" ? products.data.filter((p) => p.active) : [];
    const byKey = new Map<string, { id: string; name: string; category: string; segment: string | null }>();
    for (const p of list) if (!byKey.has(p.productKey)) byKey.set(p.productKey, { id: p.productKey, name: [p.name, p.grade].filter((x) => x && x.trim()).join(" "), category: p.category, segment: p.segment });
    return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [products]);
  const shownProducts = form.segment ? productGroups.filter((p) => fitsType(p.segment, form.segment!)) : [];

  // ── Conflict check (checkTerritoryConflict), 800 ms after the coverage changes. ──
  const [conflict, setConflict] = useState<"idle" | "checking" | "clear" | "conflict">("idle");
  const [conflictWith, setConflictWith] = useState<string | null>(null);
  const coverageKey = JSON.stringify([form.state, form.cities, form.productIds]);
  useEffect(() => {
    if (!form.state || !form.productIds.length) {
      setConflict("idle");
      onConflict(false);
      return;
    }
    let live = true;
    setConflict("checking");
    const t = setTimeout(() => {
      checkCoverageConflict({ distributorId: distributor?.id ?? null, states: [form.state], cities: form.cities, productIds: form.productIds })
        .then((r) => {
          if (!live) return;
          setConflict(r.conflict ? "conflict" : "clear");
          setConflictWith(r.withId ? (others.find((o) => o.id === r.withId)?.name ?? null) : null);
          onConflict(r.conflict);
        })
        .catch(() => live && setConflict("idle"));
    }, 800);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the coverage changes
  }, [coverageKey]);

  const pins = parsePincodes(form.pinText);
  const overlaps = pincodeOverlaps(distributor?.id ?? null, pins.pincodes, others);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Step n={1} title="Distributor Identity">
          <Field label="GST Number" htmlFor="dist-gst" optional error={errors.gstNumber}>
            <Input
              id="dist-gst"
              value={form.details.gstNumber}
              onChange={(e) => onChange({ ...form, details: { ...form.details, gstNumber: e.target.value.toUpperCase().slice(0, 15) }, linkedFirmId: null })}
              placeholder="e.g. 22AAAAA0000A1Z5"
              spellCheck={false}
              className="num"
              invalid={Boolean(errors.gstNumber)}
            />
          </Field>
          {lookup.state === "checking" ? (
            <p className="flex items-center gap-2 text-label text-ink-muted">
              <Spinner className="size-4" /> Checking the GST number…
            </p>
          ) : lookup.state === "none" ? (
            <p className="text-label text-ink-muted">GSTIN not found in registry. Enter firm details manually below.</p>
          ) : lookup.state === "error" ? (
            <p className="text-label text-danger">{lookup.message}</p>
          ) : lookup.state === "found" && lookup.match ? (
            <div className="rounded-control border border-line bg-surface-alt p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={lookup.match.source === "database" ? "success" : "brand"}>{lookup.match.source === "database" ? "Found in Database" : "Verified via GST Registry"}</Badge>
                <button
                  type="button"
                  onClick={() => {
                    // Name, address and (when the address has one) PIN code from the GST record (31 Dec 2026).
                    const m = lookup.match!;
                    const pin = m.address?.match(/\b[1-9]\d{5}\b/)?.[0];
                    onChange({
                      ...form,
                      details: { ...form.details, name: titleCase(m.name), ...(m.address ? { address: m.address.slice(0, 300) } : {}), ...(pin ? { pincode: pin } : {}) },
                      linkedFirmId: m.gstin,
                    });
                  }}
                  className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-control bg-accent px-2.5 text-label font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  disabled={form.linkedFirmId === lookup.match.gstin}
                >
                  {form.linkedFirmId === lookup.match.gstin ? (
                    <>
                      <Check className="size-3.5" /> Linked
                    </>
                  ) : (
                    "Use This Firm"
                  )}
                </button>
              </div>
              <p className="mt-2 font-medium text-ink">{lookup.match.name}</p>
              <p className="num text-caption text-ink-subtle">{lookup.match.gstin}</p>
              {lookup.match.address ? <p className="mt-1 text-label text-ink-muted">{lookup.match.address}</p> : null}
              <p className="mt-1 text-caption text-ink-muted">
                {[lookup.match.state ? `State: ${lookup.match.state}` : "", lookup.match.status ? `Status: ${lookup.match.status}` : "", lookup.match.registeredOn ? `Registered: ${lookup.match.registeredOn}` : ""].filter(Boolean).join(" · ")}
              </p>
            </div>
          ) : null}
          <Field label="Firm Name" htmlFor="dist-name" error={errors.name}>
            <Input id="dist-name" value={form.details.name} onChange={(e) => setDetail("name", e.target.value)} placeholder="Enter firm name" maxLength={120} invalid={Boolean(errors.name)} disabled={lookup.state === "checking"} />
          </Field>
          <Field label="Address" htmlFor="dist-address" optional error={errors.address}>
            <Input id="dist-address" value={form.details.address} onChange={(e) => setDetail("address", e.target.value)} placeholder="Enter address" maxLength={300} />
          </Field>
          <Field label="PIN code" htmlFor="dist-pin" optional error={errors.pincode}>
            <Input id="dist-pin" value={form.details.pincode} onChange={(e) => setDetail("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="132001" inputMode="numeric" className="num" invalid={Boolean(errors.pincode)} />
          </Field>
        </Step>

        <Step n={2} title="Account Details">
          <Field label="Mobile number" htmlFor="dist-phone" error={errors.phone}>
            <Input id="dist-phone" value={form.details.phone} onChange={(e) => setDetail("phone", e.target.value.replace(/[^\d]/g, "").slice(0, 10))} placeholder="98765 43210" inputMode="numeric" leading={<span className="text-label text-ink-muted">+91</span>} leadingWide invalid={Boolean(errors.phone)} />
          </Field>
          <Field label="Email (login ID)" htmlFor="dist-email" error={errors.email} help={emailLocked ? "Their login ID. It can't change once approved." : undefined}>
            <Input id="dist-email" value={form.details.email} onChange={(e) => setDetail("email", e.target.value)} placeholder="name@company.com" type="email" autoComplete="off" spellCheck={false} disabled={emailLocked} invalid={Boolean(errors.email)} />
          </Field>
          {password ? (
            <PasswordField id="dist-password" value={password.value} onChange={password.onChange} help="A strong password is suggested; you can type your own. Creating approves them at once, and you get a message to send on WhatsApp." />
          ) : (
            <p className="text-label text-ink-muted">The email is the distributor&apos;s login ID. An Admin sets the password when approving and sends it on WhatsApp.</p>
          )}
        </Step>
      </div>

      <Step n={3} title="Distributor Type">
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Distributor type">
          {TYPES.map((t) => {
            const on = form.segment === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set({ segment: t.key, productIds: on ? form.productIds : [] })}
                className={clsx("flex items-start gap-3 rounded-sheet border p-3 text-left transition-colors", on ? "border-accent bg-accent-50" : "border-line hover:bg-hover")}
              >
                <span className={clsx("flex size-9 shrink-0 items-center justify-center rounded-control [&_svg]:size-5", on ? "bg-accent text-white" : "bg-surface-alt text-ink-muted")}>{t.icon}</span>
                <span>
                  <span className="block font-medium text-ink">{t.label}</span>
                  <span className="block text-label text-ink-muted">{t.help}</span>
                </span>
              </button>
            );
          })}
        </div>
        {errors.segment ? <p className="text-label text-danger">{errors.segment}</p> : null}
      </Step>

      <Step n={4} title="Distribution Coverage">
        <div>
          <p className="font-medium text-ink">Geographic Territory</p>
          <p className="text-label text-ink-muted">Select the state and city this distributor will serve.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="State" htmlFor="dist-state" error={errors.state}>
            <SearchPicker
              id="dist-state"
              items={states}
              value={states.find((s) => s.name === form.state) ?? null}
              onChange={(s) => set({ state: s?.name ?? "", cities: [] })}
              keyOf={(s) => s.isoCode}
              labelOf={(s) => s.name}
              searchOf={(s) => s.name.toLowerCase()}
              placeholder="Select State"
              invalid={Boolean(errors.state)}
            />
          </Field>
          <Field label="City" htmlFor="dist-city" error={errors.cities}>
            <CityMultiSelect id="dist-city" options={cities} values={form.cities} onChange={(v) => set({ cities: v })} disabled={!form.state} invalid={Boolean(errors.cities)} />
          </Field>
        </div>
        {form.cities.length ? (
          <div className="flex flex-wrap gap-1.5">
            {form.cities.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full bg-accent-50 px-2 py-0.5 text-label text-accent">
                {c}
                <button type="button" aria-label={`Remove ${c}`} onClick={() => set({ cities: form.cities.filter((x) => x !== c) })}>
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div>
          <p className="font-medium text-ink">Products they can order <span className="font-normal text-ink-subtle">(optional)</span></p>
          <p className="text-label text-ink-muted">
            {!form.segment ? "Select a distributor type first." : form.productIds.length ? `They can order only these ${form.productIds.length}.` : "None chosen: they can order every product of their type."}
          </p>
        </div>
        {!form.segment ? (
          <div className="rounded-control border border-dashed border-line px-3 py-4 text-center text-label text-ink-muted">Select a distributor type in Step 3 to see available products.</div>
        ) : products.status === "loading" ? (
          <Spinner />
        ) : shownProducts.length === 0 ? (
          <p className="text-label text-ink-muted">No products found for this distributor type. Add products first.</p>
        ) : (
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {categoriesOf(shownProducts).map(([category, items]) => {
              const ids = items.map((p) => p.id);
              const onCount = ids.filter((id) => form.productIds.includes(id)).length;
              const all = onCount === ids.length;
              return (
                <div key={category}>
                  {/* A category: tick All to take (or drop) every product in it. */}
                  <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-label font-medium text-ink-muted">
                    <input
                      type="checkbox"
                      checked={all}
                      ref={(el) => {
                        if (el) el.indeterminate = onCount > 0 && !all;
                      }}
                      onChange={() => set({ productIds: all ? form.productIds.filter((x) => !ids.includes(x)) : [...new Set([...form.productIds, ...ids])] })}
                      className="accent-[var(--color-accent)]"
                    />
                    <span className="text-ink">{CATEGORY_NAMES[category] ?? category}</span>
                    <span className="text-ink-subtle">
                      All {ids.length}
                      {onCount && !all ? ` · ${onCount} chosen` : ""}
                    </span>
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {items.map((p) => {
                      const on = form.productIds.includes(p.id);
                      return (
                        <label key={p.id} className={clsx("flex cursor-pointer items-center gap-2 rounded-control border px-3 py-1.5", on ? "border-accent bg-accent-50" : "border-line hover:bg-hover")}>
                          <input type="checkbox" checked={on} onChange={() => set({ productIds: on ? form.productIds.filter((x) => x !== p.id) : [...form.productIds, p.id] })} className="accent-[var(--color-accent)]" />
                          <span className="truncate text-body text-ink">{p.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {errors.products ? <p className="text-label text-danger">{errors.products}</p> : null}

        {conflict === "checking" ? (
          <p className="flex items-center gap-2 text-label text-ink-muted">
            <Spinner className="size-4" /> Checking for conflicts...
          </p>
        ) : conflict === "conflict" ? (
          <Banner tone="danger">{conflictWith ? `"${conflictWith}" already covers this territory for one or more of these products.` : "Another distributor already covers this territory for one or more of these products."}</Banner>
        ) : conflict === "clear" ? (
          <Banner tone="success">No conflicts. This coverage is available.</Banner>
        ) : null}

        <Field
          label="PIN codes they cover"
          htmlFor="dist-pins"
          optional
          help={`${pins.pincodes.length} PIN code${pins.pincodes.length === 1 ? "" : "s"}. Separate with commas or spaces. Enquiries from these areas will go to this distributor.`}
          error={errors.pins}
        >
          <Textarea id="dist-pins" value={form.pinText} onChange={(e) => set({ pinText: e.target.value })} rows={2} className="num" spellCheck={false} invalid={Boolean(errors.pins)} />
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
      </Step>
    </div>
  );
}

const CATEGORY_NAMES: Record<string, string> = { bulk_oil: "Bulk oil", grease: "Grease", retail: "Retail pack" };

/** Products grouped by category (A to Z), for the "All in a category" ticks. */
function categoriesOf<T extends { category: string; name: string }>(list: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const p of list) {
    const c = p.category?.trim() || "Other";
    m.set(c, [...(m.get(c) ?? []), p]);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([c, items]) => [c, items.sort((x, y) => x.name.localeCompare(y.name))]);
}

/** The products as saved on the distributor (productId = productKey, name, category). */
export function useProductNames(): Map<string, AssignedProduct> {
  const products = useProducts({ withPrices: false });
  return useMemo(() => {
    const m = new Map<string, AssignedProduct>();
    if (products.status === "ready") for (const p of products.data) if (!m.has(p.productKey)) m.set(p.productKey, { productId: p.productKey, productName: [p.name, p.grade].filter((x) => x && x.trim()).join(" "), category: p.category });
    return m;
  }, [products]);
}

/**
 * The website's City box: a dropdown showing "Select City" or "2 cities selected", × to clear
 * all, and a list with a search and a tick per city.
 */
function CityMultiSelect({ id, options, values, onChange, disabled, invalid }: { id: string; options: string[]; values: string[]; onChange: (v: string[]) => void; disabled?: boolean; invalid?: boolean }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const words = search.trim().toLowerCase();
  const shown = useMemo(() => (words ? options.filter((o) => o.toLowerCase().includes(words)) : options), [options, words]);
  const close = () => {
    setOpen(false);
    setSearch("");
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => box.current && !box.current.contains(e.target as Node) && close();
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const toggle = (c: string) => onChange(values.includes(c) ? values.filter((v) => v !== c) : [...values, c]);
  const label = values.length === 0 ? "Select City" : `${values.length} ${values.length === 1 ? "city" : "cities"} selected`;

  return (
    <div ref={box} className="relative">
      <div className={clsx("flex h-8 items-center rounded-control border bg-surface px-2.5 text-body", invalid ? "border-danger" : "border-line", disabled ? "cursor-not-allowed opacity-60" : "hover:border-line-strong")}>
        <button id={id} type="button" aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)} className={clsx("min-w-0 flex-1 truncate text-left", values.length ? "text-ink" : "text-ink-subtle")}>
          {label}
        </button>
        {values.length && !disabled ? (
          <button type="button" aria-label="Clear all" onClick={() => onChange([])} className="ml-1 text-ink-subtle hover:text-ink">
            <X className="size-4" />
          </button>
        ) : null}
        <button type="button" tabIndex={-1} aria-hidden disabled={disabled} onClick={() => setOpen((o) => !o)} className="ml-1 text-ink-subtle">
          <ChevronDown className="size-4" />
        </button>
      </div>
      {open && !disabled ? (
        <div
          className="absolute z-20 mt-1 w-full rounded-sheet border border-line bg-surface shadow-lg"
          // Escape closes only this list, not the whole form (the dialog listens for Escape too).
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <div className="p-2">
            <div className="flex items-center gap-2 rounded-control border border-line px-2">
              <Search className="size-4 text-ink-subtle" aria-hidden />
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search cities..." aria-label="Search cities" className="h-7 min-w-0 flex-1 bg-transparent text-body outline-none" />
            </div>
          </div>
          <div role="listbox" aria-multiselectable className="max-h-52 overflow-y-auto px-2 pb-2">
            {shown.length === 0 ? (
              <p className="px-2 py-2 text-caption text-ink-subtle">No results.</p>
            ) : (
              shown.slice(0, 300).map((c) => {
                const on = values.includes(c);
                return (
                  <button key={c} type="button" role="option" aria-selected={on} onClick={() => toggle(c)} className={clsx("flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-body", on ? "bg-accent-50 font-medium text-accent" : "text-ink hover:bg-hover")}>
                    <span className={clsx("flex size-4 shrink-0 items-center justify-center rounded border", on ? "border-accent bg-accent text-white" : "border-line")}>{on ? <Check className="size-3" /> : null}</span>
                    {c}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
