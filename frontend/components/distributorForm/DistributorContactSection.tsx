"use client";

import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { CreateFormSection } from "./CreateFormSection";

type DistributorContactSectionProps = {
  phone: string;
  email: string;
  onPhoneChange: (v: string) => void;
  onEmailChange: (v: string) => void;
  errors: { phone?: string; email?: string };
  disabled?: boolean;
};

export function DistributorContactSection({
  phone,
  email,
  onPhoneChange,
  onEmailChange,
  errors,
  disabled,
}: DistributorContactSectionProps) {
  return (
    <CreateFormSection step={2} title="Account Details">
      <div className="grid gap-4 sm:grid-cols-2">
        <PhoneInput id="dist-phone" label="Mobile number" value={phone} onChange={onPhoneChange} error={errors.phone} disabled={disabled} required />
        <Input
          id="dist-email"
          type="email"
          label="Email (login ID)"
          placeholder="name@company.com"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          error={errors.email}
          disabled={disabled}
        />
      </div>
      <p className="mt-3 text-xs text-textSecondary">
        The email is the distributor&apos;s login ID. An Admin sets the password when approving and sends it on WhatsApp.
      </p>
    </CreateFormSection>
  );
}
