// File: frontend/app/(dashboard)/salesperson/orders/_components/CreateOrderModal.tsx
"use client";

import { useState } from "react";

import { OrderBuilder } from "@/components/orders/OrderBuilder";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/useAuth";
import { useSalespersonDistributors } from "@/lib/useSalespersonDistributors";

type CreateOrderModalProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * A salesperson places an order for an approved distributor they onboarded. Lines and
 * prices come from the server (placeOrder, 26 Dec 2026); nothing is typed as a total.
 */
export function CreateOrderModal({ open, onClose }: CreateOrderModalProps) {
  const { userData } = useAuth();
  const { distributors } = useSalespersonDistributors(userData?.uid ?? null);
  const [distributorId, setDistributorId] = useState("");
  // A new builder each time the modal opens or the distributor changes.
  const [builderKey, setBuilderKey] = useState(0);

  const approved = distributors.filter((d) => d.status === "approved");
  const waiting = distributors.length - approved.length;
  const options = [{ label: "Select distributor…", value: "" }, ...approved.map((d) => ({ label: d.name, value: d.uid }))];

  const close = () => {
    setDistributorId("");
    setBuilderKey((k) => k + 1);
    onClose();
  };

  return (
    <Modal
      isOpen={open}
      title="Place order"
      onClose={close}
      footer={
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        <Select
          id="order-distributor"
          label="Distributor"
          options={options}
          value={distributorId}
          onChange={(e) => {
            setDistributorId(e.target.value);
            setBuilderKey((k) => k + 1);
          }}
        />
        {waiting > 0 ? <p className="text-xs text-textSecondary">{waiting === 1 ? "1 distributor is" : `${waiting} distributors are`} waiting for approval and can&apos;t order yet.</p> : null}
        <OrderBuilder key={builderKey} distributorId={distributorId || undefined} needsDistributor={!distributorId} onPlaced={close} />
      </div>
    </Modal>
  );
}
