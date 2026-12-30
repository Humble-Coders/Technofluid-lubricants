"use client";

import { useEffect, useState } from "react";

import { subscribeNotifications, type AppNotification } from "@/lib/services/notificationService";

/** The signed-in person's notifications (live); empty until signed in. */
export function useNotifications(uid: string | null) {
  const [rows, setRows] = useState<AppNotification[]>([]);
  useEffect(() => {
    if (!uid) return;
    return subscribeNotifications(uid, setRows, () => setRows([]));
  }, [uid]);
  return rows;
}
