"use client";

import { useEffect, useMemo, useState } from "react";

import { ApproveAccountModal } from "@/components/accounts/ApproveAccountModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { Select } from "@/components/ui/select";
import { useDealers } from "@/lib/hooks/useDealers";
import { createDealer, getDistributorForDealer, updateDealer, type DealerScope } from "@/lib/services/dealerService";
import { subscribeDistributors } from "@/lib/services/distributorService";
import { useAuth } from "@/lib/useAuth";
import { useSalespersonDistributors } from "@/lib/useSalespersonDistributors";
import { EMAIL_ERROR, GSTIN_ERROR, MOBILE_ERROR, PINCODE_ERROR, isValidEmail, isValidGstin, isValidMobile, isValidPincode, mobileDigits } from "@/lib/validation/contact";
import type { Dealer } from "@/types/dealer";

type Viewer = "admin" | "distributor" | "salesperson";
type Choice = { id: string; name: string; createdBy: string };

/** The distributors a viewer may add dealers under. */
function useDistributorChoices(viewer: Viewer, uid: string | null): Choice[] {
  const [all, setAll] = useState<Choice[]>([]);
  const { distributors: mine } = useSalespersonDistributors(viewer === "salesperson" ? uid : null);
  const [self, setSelf] = useState<Choice | null>(null);
  // Every approved distributor: only an Admin reads them all.
  useEffect(() => {
    if (viewer !== "admin") return;
    return subscribeDistributors((rows) => setAll(rows.filter((d) => d.status === "approved").map((d) => ({ id: d.uid, name: d.name, createdBy: d.createdBy ?? "" }))));
  }, [viewer]);
  useEffect(() => {
    if (viewer !== "distributor" || !uid) return;
    let live = true;
    getDistributorForDealer(uid).then((d) => live && d && setSelf({ id: uid, name: d.name, createdBy: d.createdBy }));
    return () => {
      live = false;
    };
  }, [viewer, uid]);
  if (viewer === "admin") return all;
  if (viewer === "salesperson") return mine.filter((d) => d.status === "approved").map((d) => ({ id: d.uid, name: d.name, createdBy: d.createdBy ?? "" }));
  return self ? [self] : [];
}

/**
 * Dealers (26 Dec 2026). Admin: every dealer, add under any distributor, approve. A
 * distributor: their own dealers, add under themselves. A salesperson: dealers under the
 * distributors they added, add under those. Every new dealer waits for an Admin's approval.
 */
export function DealersPage({ viewer }: { viewer: Viewer }) {
  const { userData } = useAuth();
  const uid = userData?.uid ?? null;
  const scope: DealerScope | null = !uid ? null : viewer === "admin" ? { all: true } : viewer === "distributor" ? { distributorId: uid } : { salespersonId: uid };
  const { dealers, error, isLoading } = useDealers(scope);
  const choices = useDistributorChoices(viewer, uid);
  const [adding, setAdding] = useState(false);
  const [approving, setApproving] = useState<Dealer | null>(null);
  const [editing, setEditing] = useState<Dealer | null>(null);
  const [filter, setFilter] = useState<"all" | "pending" | "approved">("all");

  const shown = useMemo(() => dealers.filter((d) => filter === "all" || d.status === filter), [dealers, filter]);
  const pending = dealers.filter((d) => d.status === "pending").length;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-textPrimary">{viewer === "distributor" ? "My dealers" : "Dealers"}</h2>
          <p className="text-sm text-textSecondary">
            {viewer === "admin" ? "Approve new dealers to create their login." : "New dealers wait for an Admin's approval before they can log in."}
          </p>
        </div>
        {!adding && !editing ? <Button onClick={() => setAdding(true)}>Add dealer</Button> : null}
      </div>

      {adding ? <DealerForm viewer={viewer} uid={uid} choices={choices} onDone={() => setAdding(false)} /> : null}
      {editing ? <DealerForm key={editing.id} viewer={viewer} uid={uid} choices={choices} editing={editing} onDone={() => setEditing(null)} /> : null}

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {(["all", "pending", "approved"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${filter === f ? "border-accent bg-accent/10 text-textPrimary" : "border-border text-textSecondary hover:bg-page"}`}
            >
              {f === "all" ? `All (${dealers.length})` : f === "pending" ? `Waiting for approval (${pending})` : `Approved (${dealers.length - pending})`}
            </button>
          ))}
        </div>
        {isLoading ? (
          <p className="py-6 text-sm text-textSecondary">Loading dealers…</p>
        ) : error ? (
          <p className="py-6 text-sm text-danger">Couldn&apos;t load dealers: {error}</p>
        ) : shown.length === 0 ? (
          <p className="py-6 text-sm text-textSecondary">{dealers.length === 0 ? "No dealers yet." : "No dealers here."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-textSecondary">
                  <th className="py-2 pr-3 font-medium">Dealer</th>
                  <th className="py-2 pr-3 font-medium">Login email</th>
                  {viewer !== "distributor" ? <th className="py-2 pr-3 font-medium">Distributor</th> : null}
                  <th className="py-2 pr-3 font-medium">Status</th>
                  {viewer === "admin" ? <th className="py-2" /> : null}
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">
                      <p className="text-textPrimary">{d.name}</p>
                      <p className="text-xs text-textSecondary">{d.phone ? `+91 ${mobileDigits(d.phone)}` : ""}</p>
                    </td>
                    <td className="py-2 pr-3 text-textSecondary">{d.email}</td>
                    {viewer !== "distributor" ? <td className="py-2 pr-3 text-textSecondary">{d.distributorName}</td> : null}
                    <td className="py-2 pr-3">
                      <Badge variant={d.status === "approved" ? "approved" : "pending"}>{d.status === "approved" ? "Approved" : "Waiting for approval"}</Badge>
                    </td>
                    {viewer === "admin" ? (
                      <td className="py-2 text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAdding(false);
                              setEditing(d);
                            }}
                          >
                            Edit
                          </Button>
                          {d.status === "pending" ? (
                            <Button size="sm" onClick={() => setApproving(d)}>
                              Approve
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {approving ? <ApproveAccountModal kind="dealer" id={approving.id} name={approving.name} phone={approving.phone} onClose={() => setApproving(null)} /> : null}
    </section>
  );
}

function DealerForm({ viewer, uid, choices, editing, onDone }: { viewer: Viewer; uid: string | null; choices: Choice[]; editing?: Dealer; onDone: () => void }) {
  const [name, setName] = useState(editing?.name ?? "");
  const [phone, setPhone] = useState(editing?.phone ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  const [gstNumber, setGstNumber] = useState(editing?.gstNumber ?? "");
  const [address, setAddress] = useState(editing?.address ?? "");
  const [pincode, setPincode] = useState(editing?.pincode ?? "");
  const [distributorId, setDistributorId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An approved dealer signs in with this email, so it can't change here.
  const emailLocked = editing?.status === "approved";

  const chosen = editing ? null : viewer === "distributor" ? choices[0] : choices.find((c) => c.id === distributorId);
  const changed =
    !editing ||
    name.trim() !== editing.name.trim() ||
    mobileDigits(phone) !== mobileDigits(editing.phone) ||
    (!emailLocked && email.trim().toLowerCase() !== editing.email.trim().toLowerCase()) ||
    gstNumber.trim().toUpperCase() !== (editing.gstNumber ?? "").trim().toUpperCase() ||
    address.trim() !== (editing.address ?? "").trim() ||
    pincode.trim() !== (editing.pincode ?? "").trim();
  const problem = !name.trim()
    ? "Type the dealer's name."
    : !isValidMobile(phone)
      ? MOBILE_ERROR
      : !isValidEmail(email)
        ? EMAIL_ERROR
        : gstNumber.trim() && !isValidGstin(gstNumber)
          ? GSTIN_ERROR
          : pincode.trim() && !isValidPincode(pincode)
            ? PINCODE_ERROR
            : !editing && !chosen
              ? viewer === "distributor"
                ? "Loading your details…"
                : "Choose the distributor."
              : null;

  const save = async () => {
    if (problem || !uid || !changed) return;
    setBusy(true);
    setError(null);
    try {
      if (editing) await updateDealer(editing, { name, phone, email: emailLocked ? undefined : email, gstNumber, address, pincode });
      else if (chosen) await createDealer({ name, phone, email, gstNumber, address, pincode, distributorId: chosen.id, distributorName: chosen.name, salespersonId: chosen.createdBy, createdBy: uid });
      onDone();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setError(/permission/i.test(msg) ? (editing ? "You can't edit this dealer." : "You can't add a dealer under this distributor.") : editing ? "Couldn't save the changes. Please try again." : "Couldn't add the dealer. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="mb-4 text-base font-semibold text-textPrimary">{editing ? `Edit ${editing.name}` : "New dealer"}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input id="dealer-name" label="Dealer name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        <PhoneInput id="dealer-phone" label="Mobile number" value={phone} onChange={setPhone} />
        <Input
          id="dealer-email"
          label="Email (login ID)"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          type="email"
          maxLength={120}
          disabled={emailLocked}
          helperText={emailLocked ? "This is their login, so it can't be changed here." : undefined}
          error={email.trim() && !isValidEmail(email) ? EMAIL_ERROR : undefined}
        />
        <Input
          id="dealer-gst"
          label="GSTIN (optional)"
          value={gstNumber}
          onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
          maxLength={15}
          error={gstNumber.trim().length === 15 && !isValidGstin(gstNumber) ? GSTIN_ERROR : undefined}
        />
        <Input id="dealer-address" label="Address (optional)" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
        <Input
          id="dealer-pincode"
          label="PIN code (optional)"
          value={pincode}
          onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          maxLength={6}
          placeholder="132001"
          error={pincode.length === 6 && !isValidPincode(pincode) ? PINCODE_ERROR : undefined}
        />
        {!editing && viewer !== "distributor" ? (
          <div className="sm:col-span-2">
            <Select
              id="dealer-distributor"
              label="Distributor"
              options={[{ label: choices.length ? "Choose the distributor…" : "No approved distributors yet", value: "" }, ...choices.map((c) => ({ label: c.name, value: c.id }))]}
              value={distributorId}
              onChange={(e) => setDistributorId(e.target.value)}
            />
          </div>
        ) : null}
      </div>
      {error ? (
        <p className="mt-3 text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {problem ? <span className="mr-auto text-xs text-textSecondary">{problem}</span> : editing && !changed ? <span className="mr-auto text-xs text-textSecondary">Nothing changed yet.</span> : null}
        <Button variant="secondary" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void save()} isLoading={busy} disabled={Boolean(problem) || !changed}>
          {editing ? "Save changes" : "Add dealer"}
        </Button>
      </div>
    </Card>
  );
}
