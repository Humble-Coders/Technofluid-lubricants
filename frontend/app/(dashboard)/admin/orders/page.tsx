// File: frontend/app/(dashboard)/admin/orders/page.tsx
"use client";

import { useMemo, useState } from "react";

import { Card } from "@/components/ui/card";

import { orderStatusKey, orderStatusLabel, type OrderStatusKey } from "@/lib/orderStatus";
import { updateOrderStatus } from "@/lib/services/orderService";
import { useAuth } from "@/lib/useAuth";
import { useOrders } from "@/lib/useOrders";
import { OrdersFilters } from "./_components/OrdersFilters";
import { OrdersTable } from "./_components/OrdersTable";

export default function OrdersPage() {
  const { orders } = useOrders();
  const { userData } = useAuth();
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateRangeFilter, setDateRangeFilter] = useState("all");

  const filteredOrders = useMemo(() => {
    let rows = orders;

    const normalizedSearch = searchQuery.trim().toLowerCase();
    if (normalizedSearch) {
      rows = rows.filter((order) => {
        const distributorName = order.distributorName.toLowerCase();
        const itemsSummary = order.itemsSummary.toLowerCase();
        return (
          distributorName.includes(normalizedSearch) ||
          itemsSummary.includes(normalizedSearch)
        );
      });
    }

    if (statusFilter !== "all") {
      rows = rows.filter((order) => orderStatusKey(order.status) === statusFilter);
    }

    if (dateRangeFilter !== "all") {
      const dayWindow = Number(dateRangeFilter);
      rows = rows.filter((order) => {
        const createdAt = new Date(order.createdAt).getTime();
        const now = Date.now();
        const diffDays = (now - createdAt) / (1000 * 60 * 60 * 24);
        return diffDays <= dayWindow;
      });
    }

    return rows;
  }, [orders, searchQuery, statusFilter, dateRangeFilter]);

  const handleStatusUpdate = async (orderId: string, value: OrderStatusKey) => {
    if (!userData?.uid) return;
    setSavingId(orderId);
    setStatusError(null);
    try {
      await updateOrderStatus(orderId, value, { uid: userData.uid, name: userData.name ?? "" });
    } catch {
      setStatusError(`Couldn't change the status to "${orderStatusLabel(value)}". Please try again.`);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="space-y-5">
      <Card>
        <OrdersFilters
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          dateRangeFilter={dateRangeFilter}
          onSearchChange={setSearchQuery}
          onStatusChange={setStatusFilter}
          onDateRangeChange={setDateRangeFilter}
        />
      </Card>

      {statusError ? (
        <p className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">
          {statusError}
        </p>
      ) : null}

      <OrdersTable
        orders={filteredOrders}
        onStatusChange={(id, v) => void handleStatusUpdate(id, v)}
        savingId={savingId}
      />
    </section>
  );
}
