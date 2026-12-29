// File: frontend/app/(dashboard)/salesperson/orders/_components/OrdersTable.tsx
"use client";

import { useState } from "react";
import {
  OrderUrgencyCell,
  OrderUrgencyModal,
  type UrgencyOrder,
} from "@/components/orders/OrderUrgency";
import { formatPaise } from "@/lib/format";
import { orderStatusLabel, orderStatusTone } from "@/lib/orderStatus";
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

type OrdersTableProps = {
  orders: Order[];
  loading?: boolean;
};

export function OrdersTable({ orders, loading = false }: OrdersTableProps) {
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
            <TH>Distributor</TH>
            <TH>Items</TH>
            <TH>Qty</TH>
            <TH>Amount</TH>
            <TH>Status</TH>
            <TH>Needed</TH>
            <TH>Date</TH>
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
                <TD className="font-medium">{order.distributorName}</TD>
                <TD className="text-sm text-textSecondary">
                  {order.itemsSummary}
                </TD>
                <TD>{order.totalQty}</TD>
                <TD className="font-medium">
                  {formatPaise(typeof order.totalPaise === "number" ? order.totalPaise : Math.round(order.totalAmount * 100))}
                </TD>
                <TD>
                  <Badge variant={orderStatusTone(order.status)}>{orderStatusLabel(order.status)}</Badge>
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
                <TD className="text-sm text-textSecondary">
                  {formatDate(order.createdAt)}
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
