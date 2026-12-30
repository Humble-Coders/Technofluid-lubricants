// File: frontend/app/(dashboard)/distributor/orders/_components/DistributorOrdersTable.tsx
"use client";

import { useState } from "react";
import {
  OrderUrgencyCell,
  OrderUrgencyModal,
  type UrgencyOrder,
} from "@/components/orders/OrderUrgency";
import { orderStatusLabel, orderStatusTone } from "@/lib/orderStatus";
import { formatPaise } from "@/lib/format";
import { Timestamp } from "firebase/firestore";

import { Badge } from "@/components/ui/badge";
import { OrderDetailPanel } from "@/components/orders/OrderDetailPanel";
import { useAuth } from "@/lib/useAuth";
import { Table, TableBody, TD, TH, TableHead } from "@/components/ui/table";
import type { Order } from "@/types/order";

function formatDate(value: Order["createdAt"]): string {
  if (!value) return "-";
  const date =
    value instanceof Timestamp
      ? value.toDate()
      : new Date(value as string | Date);
  return date.toLocaleDateString();
}

type DistributorOrdersTableProps = {
  orders: Order[];
  loading?: boolean;
};

export function DistributorOrdersTable({
  orders,
  loading = false,
}: DistributorOrdersTableProps) {
  const [urgencyFor, setUrgencyFor] = useState<UrgencyOrder | null>(null);
  // The order open in the side panel (looked up in the live list, so it follows changes).
  const [openId, setOpenId] = useState<string | null>(null);
  const { userData } = useAuth();
  const openOrder = openId ? orders.find((o) => o.id === openId) ?? null : null;
  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">Loading...</div>
    );
  }

  return (
    <>
      <Table>
        <TableHead>
          <tr>
            <TH>Order ID</TH>
            <TH>Date</TH>
            <TH>Items</TH>
            <TH>Qty</TH>
            <TH>Amount</TH>
            <TH>Status</TH>
            <TH>Needed</TH>
            <TH><span className="sr-only">Open</span></TH>
          </tr>
        </TableHead>
        <TableBody>
          {orders.length === 0 ? (
            <tr>
              <td
                colSpan={8}
                className="px-4 py-8 text-center text-sm text-textSecondary"
              >
                No orders found.
              </td>
            </tr>
          ) : (
            orders.map((order) => (
              <tr
                key={order.id}
                onClick={() => setOpenId(order.id)}
                onKeyDown={(e) => e.key === "Enter" && setOpenId(order.id)}
                tabIndex={0}
                className="cursor-pointer transition-colors hover:bg-page focus-visible:bg-page focus-visible:outline-none"
              >
                <TD className="font-mono text-xs text-textSecondary">
                  {order.id.slice(0, 8)}…
                </TD>
                <TD className="text-sm text-textSecondary">
                  {formatDate(order.createdAt)}
                </TD>
                <TD className="text-sm text-textSecondary">
                  {order.itemsSummary}
                </TD>
                <TD>{order.totalQty}</TD>
                <TD className="font-medium">
                  <span>
                    {formatPaise(Math.round(order.totalAmount * 100))}
                  </span>
                  {order.discount && order.discount > 0 ? (
                    <span className="ml-1 text-xs text-success">
                      (-{formatPaise(Math.round(order.discount * 100))})
                    </span>
                  ) : null}
                </TD>
                <TD>
                  <Badge variant={orderStatusTone(order.status)}>
                    {orderStatusLabel(order.status)}
                  </Badge>
                  {order.dispatchInvoices?.length ? (
                    <span className="mt-1 block text-xs text-textSecondary">
                      {order.dispatchInvoices.map((d) => `Invoice ${d.invoiceNo}${order.dispatchInvoices!.length > 1 ? ` (dispatch ${d.dispatchNo})` : ""}`).join(", ")}
                    </span>
                  ) : null}
                </TD>
                <TD>
                  {/* Changing how soon it's needed doesn't open the order. */}
                  <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} role="presentation">
                    <OrderUrgencyCell
                      order={order as UrgencyOrder}
                      onChange={() => setUrgencyFor(order as UrgencyOrder)}
                    />
                  </span>
                </TD>
                <TD className="text-right">
                  <span className="text-sm font-medium text-accent">View</span>
                </TD>
              </tr>
            ))
          )}
        </TableBody>
      </Table>
      {openOrder ? <OrderDetailPanel order={openOrder} myUid={userData?.uid ?? null} onClose={() => setOpenId(null)} /> : null}
      {urgencyFor ? (
        <OrderUrgencyModal
          order={urgencyFor}
          onClose={() => setUrgencyFor(null)}
        />
      ) : null}
    </>
  );
}
