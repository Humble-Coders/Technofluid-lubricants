// File: frontend/lib/useSalespersons.ts
"use client";

import { logError } from "@/lib/log";
import { useEffect, useState } from "react";

import type { SalespersonRow } from "@/app/(dashboard)/admin/_data/mockData";
import { USER_ROLES } from "@/lib/constants";
import { deleteUser } from "@/lib/api/admin";
import {
  approveUser,
  createUserInFirestore,
  subscribeUsersByRole,
  updateUser,
} from "@/lib/services/userService";

type CreateSalespersonInput = {
  name: string;
  phone: string;
  email: string;
  createdBy?: string;
};

function toDate(value: unknown): string {
  if (value && typeof value === "object" && "toDate" in value) {
    const timestamp = value as { toDate: () => Date };
    return timestamp.toDate().toISOString().slice(0, 10);
  }

  if (typeof value === "string") {
    return value.slice(0, 10);
  }

  return new Date().toISOString().slice(0, 10);
}

export function useSalespersons() {
  const [salespersons, setSalespersons] = useState<SalespersonRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeUsersByRole(
      USER_ROLES.SALESPERSON,
      (queryRows) => {
        try {
          const salespersonsData: SalespersonRow[] = queryRows.map((row) => ({
            id: row.uid,
            name: row.name,
            phone: row.phone || "",
            email: row.email,
            status: row.status === "approved" ? "approved" : "pending",
            createdAt: toDate(row.createdAt),
          }));

          setSalespersons(salespersonsData);
          setError(null);
          setLoading(false);
        } catch (err) {
          logError("Error processing salespersons:", err);
          setError(
            err instanceof Error
              ? err.message
              : "Failed to process salespersons",
          );
          setLoading(false);
        }
      },
      (err) => {
        logError("Error listening to salespersons:", err);
        setError(
          err instanceof Error ? err.message : "Failed to fetch salespersons",
        );
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, []);

  const approveSalesperson = async (salespersonId: string) => {
    try {
      await approveUser(salespersonId);
    } catch (err) {
      logError("Error approving salesperson:", err);
      throw err;
    }
  };

  const createSalesperson = async (salespersonData: CreateSalespersonInput) => {
    try {
      const newSalesperson = await createUserInFirestore({
        email: salespersonData.email,
        name: salespersonData.name,
        phone: salespersonData.phone,
        role: USER_ROLES.SALESPERSON,
        createdBy: salespersonData.createdBy,
      });

      return {
        id: newSalesperson.uid,
        name: newSalesperson.name,
        phone: newSalesperson.phone || "",
        email: newSalesperson.email,
        status: "pending",
        createdAt: new Date().toISOString().slice(0, 10),
      } as SalespersonRow;
    } catch (err) {
      logError("Error creating salesperson:", err);
      throw err;
    }
  };

  const updateSalesperson = async (
    id: string,
    fields: { name?: string; phone?: string },
  ) => {
    try {
      await updateUser(id, fields);
    } catch (err) {
      logError("Error updating salesperson:", err);
      throw err;
    }
  };

  const deleteSalesperson = async (id: string) => {
    try {
      await deleteUser({ uid: id });
    } catch (err) {
      logError("Error deleting salesperson:", err);
      throw err;
    }
  };

  return {
    salespersons,
    loading,
    error,
    approveSalesperson,
    createSalesperson,
    updateSalesperson,
    deleteSalesperson,
  };
}
