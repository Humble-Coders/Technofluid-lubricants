"use client";

import { Input } from "@/components/ui/input";
import { GstDistributorLookup } from "./GstDistributorLookup";
import { CreateFormSection } from "./CreateFormSection";

type DistributorIdentitySectionProps = {
  gstNumber: string;
  firmName: string;
  address: string;
  pincode: string;
  onPincodeChange: (v: string) => void;
  onGstChange: (v: string) => void;
  onNameChange: (v: string) => void;
  onAddressChange: (v: string) => void;
  onLinkedFirmIdChange: (id: string | null) => void;
  onAutoFillState?: (state: string) => void;
  onAutoFillCity?: (city: string) => void;
  errors: { gstNumber?: string; firmName?: string; address?: string; pincode?: string };
  disabled?: boolean;
  /** Name, address and PIN locked (GST stays editable): an existing distributor is shown. */
  detailsDisabled?: boolean;
};

export function DistributorIdentitySection({
  gstNumber,
  firmName,
  address,
  pincode,
  onPincodeChange,
  onGstChange,
  onNameChange,
  onAddressChange,
  onLinkedFirmIdChange,
  onAutoFillState,
  onAutoFillCity,
  errors,
  disabled,
  detailsDisabled,
}: DistributorIdentitySectionProps) {
  return (
    <CreateFormSection step={1} title="Distributor Identity">
      <GstDistributorLookup
        gstNumber={gstNumber}
        firmName={firmName}
        address={address}
        onGstChange={onGstChange}
        onNameChange={onNameChange}
        onAddressChange={onAddressChange}
        onLinkedFirmIdChange={onLinkedFirmIdChange}
        onAutoFillState={onAutoFillState}
        onAutoFillCity={onAutoFillCity}
        autoFillAddress
        onAutoFillPincode={detailsDisabled ? undefined : onPincodeChange}
        gstError={errors.gstNumber}
        nameError={errors.firmName}
        addressError={errors.address}
        disabled={disabled}
        detailsDisabled={detailsDisabled}
      />
      <div className="mt-4 max-w-xs">
        <Input
          id="dist-pincode"
          label="PIN code"
          value={pincode}
          onChange={(e) => onPincodeChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          placeholder="132001"
          maxLength={6}
          error={errors.pincode}
          disabled={disabled || detailsDisabled}
        />
      </div>
    </CreateFormSection>
  );
}
