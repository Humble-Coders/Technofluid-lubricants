// File: frontend/app/(dashboard)/admin/orders/_components/OrdersTable.tsx
"use client";

import { useState } from "react";
import {
  OrderUrgencyCell,
  OrderUrgencyModal,
  type UrgencyOrder,
} from "@/components/orders/OrderUrgency";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TD, TH, TableHead } from "@/components/ui/table";

import { formatPaise } from "@/lib/format";
import {
  ORDER_STATUSES,
  orderStatusKey,
  orderStatusLabel,
  orderStatusTone,
  type OrderStatusKey,
} from "@/lib/orderStatus";
import type { OrderRow } from "../../_data/mockData";

type OrdersTableProps = {
  orders: OrderRow[];
  onStatusChange: (orderId: string, value: OrderStatusKey) => void;
  /** The order whose status is being saved. */
  savingId?: string | null;
};

export function OrdersTable({
  orders,
  onStatusChange,
  savingId,
}: OrdersTableProps) {
  const [urgencyFor, setUrgencyFor] = useState<UrgencyOrder | null>(null);
  return (
    <>
      <Table>
        <TableHead>
          <tr>
            <TH>Distributor Name</TH>
            <TH>Items Summary</TH>
            <TH>Total Qty</TH>
            <TH>Total Amount</TH>
            <TH>Status</TH>
            <TH>Needed</TH>
            <TH>Created At</TH>
            <TH>Update Status</TH>
          </tr>
        </TableHead>
        <TableBody>
          {orders.length === 0 ? (
            <tr>
              <td
                colSpan={8}
                className="px-4 py-8 text-center text-sm text-textSecondary"
              >
                No records found.
              </td>
            </tr>
          ) : (
            orders.map((order) => (
              <tr key={order.id}>
                <TD>{order.distributorName}</TD>
                <TD>{order.itemsSummary}</TD>
                <TD>{order.totalQty}</TD>
                <TD>
                  {formatPaise(
                    typeof order.totalPaise === "number"
                      ? order.totalPaise
                      : Math.round(order.totalAmount * 100),
                  )}
                </TD>
                <TD>
                  <Badge variant={orderStatusTone(order.status)}>
                    {orderStatusLabel(order.status)}
                  </Badge>
                </TD>
                <TD>
                  <OrderUrgencyCell
                    order={order as UrgencyOrder}
                    onChange={() => setUrgencyFor(order as UrgencyOrder)}
                  />
                </TD>
                <TD>{order.createdAt}</TD>
                <TD>
                  <Select
                    id={`status-${order.id}`}
                    label=""
                    className="min-w-35"
                    options={ORDER_STATUSES.map((s) => ({
                      label: s.label,
                      value: s.value,
                    }))}
                    value={orderStatusKey(order.status)}
                    disabled={savingId === order.id}
                    onChange={(event) =>
                      onStatusChange(
                        order.id,
                        event.target.value as OrderStatusKey,
                      )
                    }
                  />
                </TD>
              </tr>
            ))
          )}
        </TableBody>
      </Table>
      {urgencyFor ? (
        <OrderUrgencyModal
          order={urgencyFor}
          onClose={() => setUrgencyFor(null)}
        />
      ) : null}
    </>
  );
}
