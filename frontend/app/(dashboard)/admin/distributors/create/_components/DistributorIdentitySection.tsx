"use client";

import { Input } from "@/components/ui/input";
import { GstDistributorLookup } from "../../_components/GstDistributorLookup";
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
        autoFillAddress={false}
        gstError={errors.gstNumber}
        nameError={errors.firmName}
        addressError={errors.address}
        disabled={disabled}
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
          disabled={disabled}
        />
      </div>
    </CreateFormSection>
  );
}
