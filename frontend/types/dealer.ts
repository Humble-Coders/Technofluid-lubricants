// File: frontend/types/dealer.ts
import type { FirestoreDateValue } from "@/types/order";

/** A dealer: belongs to one distributor; pending until an Admin approves (26 Dec 2026). */
export type Dealer = {
  id: string;
  name: string;
  phone: string;
  /** The login ID once approved. */
  email: string;
  gstNumber?: string;
  address?: string;
  pincode?: string;
  distributorId: string;
  distributorName: string;
  /** The salesperson who added the distributor (sees its dealers). */
  salespersonId: string;
  status: "pending" | "approved";
  isActive: boolean;
  createdBy: string;
  createdAt?: FirestoreDateValue;
};

export type CreateDealerInput = {
  name: string;
  phone: string;
  email: string;
  gstNumber?: string;
  address?: string;
  pincode?: string;
  distributorId: string;
  distributorName: string;
  /** The distributor's createdBy (the rules check it). */
  salespersonId: string;
  createdBy: string;
};
