import { collection, doc, limit, onSnapshot, query, serverTimestamp, updateDoc, where, type Unsubscribe } from "firebase/firestore";

import { db } from "@/lib/firebase";

/**
 * Website enquiries for a distributor's PIN codes (Sharnya, 30 Dec 2026). Written only by the
 * submitAreaEnquiry function; the distributor reads theirs and marks them handled.
 */
export type Enquiry = {
  id: string;
  name: string;
  phone: string;
  message: string;
  pincode: string | null;
  status: "new" | "handled";
  handledBy: string | null;
  createdAt: Date | null;
};

const toDate = (v: unknown): Date | null => (v && typeof v === "object" && "toDate" in v ? (v as { toDate: () => Date }).toDate() : null);

export function subscribeMyEnquiries(uid: string, onChange: (rows: Enquiry[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "enquiries"), where("distributorIds", "array-contains", uid), limit(200)),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              name: String(x.name ?? ""),
              phone: String(x.phone ?? ""),
              message: String(x.message ?? ""),
              pincode: x.pincode ? String(x.pincode) : null,
              status: x.status === "handled" ? "handled" : "new",
              handledBy: x.handledBy ? String(x.handledBy) : null,
              createdAt: toDate(x.createdAt),
            } satisfies Enquiry;
          })
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
      ),
    (e) => onError?.(e),
  );
}

export async function setEnquiryHandled(id: string, handled: boolean, byName: string): Promise<void> {
  await updateDoc(doc(db, "enquiries", id), {
    status: handled ? "handled" : "new",
    handledBy: handled ? byName : null,
    handledAt: handled ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  });
}
