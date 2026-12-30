// File: frontend/lib/services/notificationService.ts
import { collection, doc, limit, onSnapshot, query, serverTimestamp, updateDoc, where, type Unsubscribe } from "firebase/firestore";

import { db } from "@/lib/firebase";

/** A message for one person (30 Dec 2026), written by the server; they only mark it read. */
export type AppNotification = { id: string; title: string; body: string; link: string; read: boolean; createdAt: Date | null };

const toDate = (v: unknown): Date | null => (v && typeof v === "object" && "toDate" in v ? (v as { toDate: () => Date }).toDate() : null);

/** The person's latest notifications, newest first (live). */
export function subscribeNotifications(uid: string, onChange: (rows: AppNotification[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "notifications"), where("userId", "==", uid), limit(50)),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => {
            const x = d.data();
            return { id: d.id, title: String(x.title ?? ""), body: String(x.body ?? ""), link: String(x.link ?? ""), read: x.read === true, createdAt: toDate(x.createdAt) };
          })
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
      ),
    (e) => onError?.(e),
  );
}

export async function markNotificationRead(id: string): Promise<void> {
  await updateDoc(doc(db, "notifications", id), { read: true, readAt: serverTimestamp() });
}
