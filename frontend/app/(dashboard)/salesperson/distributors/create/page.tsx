// File: frontend/app/(dashboard)/salesperson/distributors/create/page.tsx
"use client";

import { EMAIL_ERROR, GSTIN_ERROR, MOBILE_ERROR, PINCODE_ERROR, isValidEmail, isValidGstin, isValidMobile, isValidPincode, mobileDigits } from "@/lib/validation/contact";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { State } from "country-state-city";

import { Button } from "@/components/ui/button";
import { useProducts } from "@/lib/useProducts";
import { useAuth } from "@/lib/useAuth";
import { createDistributorInFirestore, findDistributorByGst, linkDistributorToSalesperson } from "@/lib/services/distributorService";
import type { AssignedProduct, Distributor, DistributorType, Territory } from "@/types/distributor";
import { DistributorIdentitySection } from "@/components/distributorForm/DistributorIdentitySection";
import { DistributorContactSection } from "@/components/distributorForm/DistributorContactSection";
import { DistributorTypeSection } from "@/components/distributorForm/DistributorTypeSection";
import { DistributorCoverageSection } from "@/components/distributorForm/DistributorCoverageSection";

function toTitleCase(str: string): string {
  return str.toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
}

type FormErrors = {
  firmName?: string;
  phone?: string;
  email?: string;
  gstNumber?: string;
  pincode?: string;
  distributorType?: string;
  territory?: string;
  city?: string;
  assignedProducts?: string;
};

const EMPTY_TERRITORY: Territory = { states: [], districts: [], cities: [] };

export default function SalespersonCreateDistributorPage() {
  const router = useRouter();
  const { userData } = useAuth();
  const { products } = useProducts();

  const [gstNumber, setGstNumber] = useState("");
  const [firmName, setFirmName] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [linkedFirmId, setLinkedFirmId] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  const [distributorType, setDistributorType] = useState<DistributorType | "">("");

  const [territory, setTerritory] = useState<Territory>(EMPTY_TERRITORY);
  const [assignedProducts, setAssignedProducts] = useState<AssignedProduct[]>([]);
  const [hasConflict, setHasConflict] = useState(false);

  // The GST number belongs to a distributor already (Sharnya, 30 Dec 2026): its details are
  // filled in and locked, and the button links it to this salesperson instead of creating it.
  const [existing, setExisting] = useState<Distributor | null>(null);
  const [owner, setOwner] = useState<"you" | "other_salesperson" | "nobody">("nobody");
  const lookupId = useRef(0);
  const filled = useRef(false);
  const mine = existing !== null && owner === "you";
  const taken = existing !== null && owner === "other_salesperson";

  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const availableProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products],
  );

  const showExisting = (d: Distributor) => {
    filled.current = true;
    setExisting(d);
    setFirmName(d.name);
    setAddress(d.address ?? "");
    setPincode(d.pincode ?? "");
    setPhone(d.phone ?? "");
    setEmail(d.email ?? "");
    setDistributorType(d.distributorType ?? "");
    setTerritory(d.territory ?? EMPTY_TERRITORY);
    setAssignedProducts(d.assignedProducts ?? []);
    setLinkedFirmId(null);
    setErrors({});
  };

  const clearExisting = () => {
    setExisting(null);
    if (!filled.current) return;
    filled.current = false;
    setFirmName("");
    setAddress("");
    setPincode("");
    setPhone("");
    setEmail("");
    setDistributorType("");
    setTerritory(EMPTY_TERRITORY);
    setAssignedProducts([]);
  };

  const lookUpGst = async (value: string) => {
    const id = ++lookupId.current;
    const gst = value.trim().toUpperCase();
    if (!isValidGstin(gst)) {
      clearExisting();
      return;
    }
    try {
      const found = await findDistributorByGst(gst);
      if (id !== lookupId.current) return;
      if (found) {
        setOwner(found.owner);
        showExisting(found.distributor);
      } else clearExisting();
    } catch {
      // Lookup failed: the form still creates; the office sees any duplicate when approving.
    }
  };

  const handleAutoFillState = (stateName: string) => {
    const normalized = stateName.trim().toLowerCase();
    const matched = State.getStatesOfCountry("IN").find(
      (s) => s.name.toLowerCase() === normalized,
    );
    if (matched) {
      setTerritory({ states: [matched.name], districts: [], cities: [] });
      setErrors((p) => ({ ...p, territory: undefined, city: undefined }));
    }
  };

  const handleAutoFillCity = (cityName: string) => {
    const normalized = cityName.trim();
    if (normalized) {
      setTerritory((prev) => ({ ...prev, cities: [normalized] }));
      setErrors((p) => ({ ...p, city: undefined }));
    }
  };

  const validate = (): boolean => {
    const next: FormErrors = {};

    if (!firmName.trim()) next.firmName = "Firm name is required.";

    if (!phone.trim()) next.phone = "Mobile number is required.";
    else if (!isValidMobile(phone)) next.phone = MOBILE_ERROR;

    if (!email.trim()) next.email = "Email is required.";
    else if (!isValidEmail(email)) next.email = EMAIL_ERROR;

    if (gstNumber.trim() && !isValidGstin(gstNumber)) next.gstNumber = GSTIN_ERROR;
    if (pincode.trim() && !isValidPincode(pincode)) next.pincode = PINCODE_ERROR;

    if (!distributorType) {
      next.distributorType = "Select a distributor type.";
    }

    if (territory.states.length === 0) {
      next.territory = "Select a state.";
    } else if (territory.cities.length === 0) {
      next.city = "Select a city.";
    }

    // Products are optional (30 Dec 2026): none chosen = every product of their type.

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async () => {
    if (!userData?.uid) return;
    if (existing) {
      if (mine || taken) return;
      setIsSubmitting(true);
      setSubmitError(null);
      try {
        await linkDistributorToSalesperson(existing.uid, userData.uid);
        router.push("/dashboard/distributors");
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "Couldn't link this distributor. Please try again.");
        setIsSubmitting(false);
      }
      return;
    }
    if (!validate()) return;
    if (hasConflict) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      await createDistributorInFirestore({
        name: toTitleCase(firmName.trim()),
        email: email.trim(),
        phone: mobileDigits(phone),
        createdBy: userData.uid,
        gstNumber: gstNumber.trim() || undefined,
        address: address.trim() || undefined,
        pincode: pincode.trim() || undefined,
        assignedProducts,
        distributorType: distributorType || undefined,
        territory,
        linkedFirmId: linkedFirmId ?? undefined,
      });
      router.push("/dashboard/distributors");
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Failed to create distributor. Please try again.",
      );
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-0.5 pb-28 sm:px-6">
      <div className="rounded-2xl border border-border bg-surface px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-textSecondary">
              Distributors
            </p>
            <h1 className="text-lg font-semibold text-textPrimary">
              Create Distributor
            </h1>
          </div>
          <span className="ml-auto rounded-full bg-page px-3 py-1 text-xs font-medium text-textSecondary">
            {existing ? "Existing distributor" : "New distributor account"}
          </span>
        </div>
      </div>

      {existing && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            mine || taken ? "border-border bg-page text-textSecondary" : "border-success/40 bg-success/5 text-textPrimary"
          }`}
        >
          {mine ? (
            <>
              <span className="font-semibold text-textPrimary">{existing.name}</span> is already in your distributors.
            </>
          ) : taken ? (
            <>
              <span className="font-semibold">{existing.name}</span> is with another salesperson. Ask the office to move it to you.
            </>
          ) : (
            <>
              <span className="font-semibold">{existing.name}</span> is already a distributor. Link it to add it to your list.
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <DistributorIdentitySection
          gstNumber={gstNumber}
          firmName={firmName}
          address={address}
          pincode={pincode}
          onPincodeChange={(v) => {
            setPincode(v);
            setErrors((p) => ({ ...p, pincode: undefined }));
          }}
          onGstChange={(v) => {
            setGstNumber(v);
            setErrors((p) => ({ ...p, gstNumber: undefined }));
            void lookUpGst(v);
          }}
          onNameChange={(v) => {
            setFirmName(v);
            setErrors((p) => ({ ...p, firmName: undefined }));
          }}
          onAddressChange={setAddress}
          onLinkedFirmIdChange={setLinkedFirmId}
          onAutoFillState={handleAutoFillState}
          onAutoFillCity={handleAutoFillCity}
          errors={{ firmName: errors.firmName, gstNumber: errors.gstNumber, pincode: errors.pincode }}
          disabled={isSubmitting}
          detailsDisabled={existing !== null}
        />

        <DistributorContactSection
          phone={phone}
          email={email}
          onPhoneChange={(v) => {
            setPhone(v);
            setErrors((p) => ({ ...p, phone: undefined }));
          }}
          onEmailChange={(v) => {
            setEmail(v);
            setErrors((p) => ({ ...p, email: undefined }));
          }}
          errors={errors}
          disabled={isSubmitting || existing !== null}
        />

        <div className="xl:col-span-2">
          <DistributorTypeSection
            value={distributorType}
            onChange={(t) => {
              setDistributorType(t);
              setAssignedProducts([]);
              setErrors((p) => ({ ...p, distributorType: undefined }));
            }}
            error={errors.distributorType}
            disabled={isSubmitting || existing !== null}
          />
        </div>

        <div className="xl:col-span-2">
          <DistributorCoverageSection
            distributorType={distributorType}
            territory={territory}
            onTerritoryChange={(t) => {
              setTerritory(t);
              setErrors((p) => ({ ...p, territory: undefined, city: undefined }));
            }}
            assignedProducts={assignedProducts}
            availableProducts={availableProducts}
            onProductsChange={(prods) => {
              setAssignedProducts(prods);
              setErrors((p) => ({ ...p, assignedProducts: undefined }));
            }}
            onConflictChange={setHasConflict}
            errors={errors}
            disabled={isSubmitting || existing !== null}
            skipConflictCheck={existing !== null}
          />
        </div>
      </div>

      {submitError && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
          {submitError}
        </div>
      )}

      <div className="fixed bottom-0 left-0 right-0 z-20 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur-sm lg:left-[var(--admin-sidebar-width,16rem)]">
        <div className="mx-auto flex max-w-6xl gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => router.push("/dashboard/distributors")}
            disabled={isSubmitting}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            isLoading={isSubmitting}
            disabled={(existing ? mine || taken : hasConflict) || isSubmitting}
            className="flex-1"
          >
            {existing ? (mine ? "Already yours" : taken ? "With another salesperson" : "Link to me") : "Create Distributor"}
          </Button>
        </div>
      </div>
    </div>
  );
}
