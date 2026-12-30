"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { GSTIN_ERROR, MOBILE_ERROR, PINCODE_ERROR, isValidGstin, isValidMobile, isValidPincode, mobileDigits } from "@/lib/validation/contact";
import { Modal } from "@/components/ui/modal";
import { useProducts } from "@/lib/useProducts";
import { DISTRIBUTOR_TYPE_CATEGORIES } from "@/lib/constants";
import { saveDistributorFirmData } from "@/lib/services/firmService";
import { GstDistributorLookup } from "./GstDistributorLookup";
import type { AssignedProduct, DistributorType } from "@/types/distributor";

export type EditDistributorFields = {
  name: string;
  phone: string;
  gstNumber?: string;
  address?: string;
  pincode?: string;
  assignedProducts?: AssignedProduct[];
};

type EditDistributorModalProps = {
  open: boolean;
  initial: EditDistributorFields & {
    id: string;
    distributorType?: DistributorType;
  };
  onClose: () => void;
  onSave: (id: string, fields: EditDistributorFields) => Promise<void>;
};

export function EditDistributorModal({
  open,
  initial,
  onClose,
  onSave,
}: EditDistributorModalProps) {
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [gstNumber, setGstNumber] = useState(initial.gstNumber ?? "");
  const [address, setAddress] = useState(initial.address ?? "");
  const [pincode, setPincode] = useState(initial.pincode ?? "");
  const [assignedProducts, setAssignedProducts] = useState<AssignedProduct[]>(
    initial.assignedProducts ?? [],
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});

  const { products } = useProducts();

  const allowedCategories = initial.distributorType
    ? DISTRIBUTOR_TYPE_CATEGORIES[initial.distributorType] ?? null
    : null;

  const filteredProducts = useMemo(() => {
    if (!initial.distributorType) return products.filter((p) => p.isActive);
    if (allowedCategories === null) return products.filter((p) => p.isActive);
    return products.filter((p) => p.isActive && p.category && allowedCategories.includes(p.category));
  }, [products, initial.distributorType, allowedCategories]);

  useEffect(() => {
    if (open) {
      setName(initial.name);
      setPhone(initial.phone);
      setGstNumber(initial.gstNumber ?? "");
      setAddress(initial.address ?? "");
      setPincode(initial.pincode ?? "");
      setAssignedProducts(initial.assignedProducts ?? []);
      setErrors({});
    }
  }, [open, initial]);

  // Save is enabled only once something really differs from what is saved.
  const sameProducts = (a: AssignedProduct[], b: AssignedProduct[]) =>
    a.length === b.length && a.every((x) => b.some((y) => y.productId === x.productId));
  const changed =
    name.trim() !== initial.name.trim() ||
    mobileDigits(phone) !== mobileDigits(initial.phone) ||
    gstNumber.trim() !== (initial.gstNumber ?? "").trim() ||
    address.trim() !== (initial.address ?? "").trim() ||
    pincode.trim() !== (initial.pincode ?? "").trim() ||
    !sameProducts(assignedProducts, initial.assignedProducts ?? []);

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Name is required.";
    if (!phone.trim()) next.phone = "Mobile number is required.";
    else if (!isValidMobile(phone)) next.phone = MOBILE_ERROR;
    if (gstNumber.trim() && !isValidGstin(gstNumber)) next.gstin = GSTIN_ERROR;
    if (pincode.trim() && !isValidPincode(pincode)) next.pincode = PINCODE_ERROR;
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const toggleProduct = (product: { id: string; name: string; category?: string }) => {
    const exists = assignedProducts.some((p) => p.productId === product.id);
    if (exists) {
      setAssignedProducts((prev) => prev.filter((p) => p.productId !== product.id));
    } else {
      setAssignedProducts((prev) => [
        ...prev,
        { productId: product.id, productName: product.name, category: product.category ?? "" },
      ]);
    }
  };

  const handleSave = async () => {
    if (!validate()) return;

    setIsLoading(true);
    try {
      const fields: EditDistributorFields = {
        name: name.trim(),
        phone: mobileDigits(phone),
        gstNumber: gstNumber.trim() || undefined,
        address: address.trim() || undefined,
        pincode: pincode.trim(),
        assignedProducts: assignedProducts.length > 0 ? assignedProducts : undefined,
      };

      await onSave(initial.id, fields);

      if (fields.gstNumber) {
        saveDistributorFirmData(fields.gstNumber, fields.name, fields.address).catch(() => {});
      }

      onClose();
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : "Failed to update" });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      title="Edit Distributor"
      onClose={onClose}
      mode="workspace"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={isLoading || !changed} title={changed ? undefined : "Nothing changed yet"}>
            {isLoading ? "Saving..." : "Save Changes"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {errors.form && (
          <div className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
            {errors.form}
          </div>
        )}

        {/* Basic info */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="edit-dist-name"
            label="Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((p) => ({ ...p, name: undefined }));
            }}
            error={errors.name}
            disabled={isLoading}
          />
          <PhoneInput
            id="edit-dist-phone"
            label="Mobile number"
            value={phone}
            onChange={(v) => {
              setPhone(v);
              setErrors((p) => ({ ...p, phone: undefined }));
            }}
            error={errors.phone}
            disabled={isLoading}
          />
        </div>

        {/* GST lookup — auto-fills name + address */}
        <GstDistributorLookup
          gstNumber={gstNumber}
          firmName={name}
          address={address}
          onGstChange={(v) => {
            setGstNumber(v);
            setErrors((p) => ({ ...p, gstin: undefined }));
          }}
          onNameChange={setName}
          onAddressChange={setAddress}
          gstError={errors.gstin}
          disabled={isLoading}
        />

        <div className="max-w-xs">
          <Input
            id="edit-dist-pincode"
            label="PIN code"
            value={pincode}
            onChange={(e) => {
              setPincode(e.target.value.replace(/\D/g, "").slice(0, 6));
              setErrors((p) => ({ ...p, pincode: undefined }));
            }}
            inputMode="numeric"
            maxLength={6}
            placeholder="132001"
            error={errors.pincode}
            disabled={isLoading}
          />
        </div>

        {/* Assigned products */}
        {filteredProducts.length > 0 && (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-textPrimary">
              Assigned Products
              {initial.distributorType && (
                <span className="ml-1.5 text-xs font-normal text-textSecondary">
                  ({initial.distributorType})
                </span>
              )}
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {filteredProducts.map((product) => {
                const isSelected = assignedProducts.some((p) => p.productId === product.id);
                return (
                  <label
                    key={product.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors ${
                      isSelected
                        ? "border-accent bg-accent/10 text-accent"
                        : "border-border bg-page text-textPrimary hover:border-accent/50"
                    } ${isLoading ? "cursor-not-allowed opacity-60" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => !isLoading && toggleProduct(product)}
                      disabled={isLoading}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-[color:var(--color-accent)]"
                    />
                    <div className="min-w-0">
                      <p className="truncate">{product.name}</p>
                      {product.category && (
                        <p className="text-xs text-textSecondary">{product.category}</p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
