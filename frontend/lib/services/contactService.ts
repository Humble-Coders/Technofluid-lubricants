// File: frontend/lib/services/contactService.ts
// Public-site enquiry form → the submitAreaEnquiry Cloud Function (Sharnya, 30 Dec 2026).
// With a PIN code a distributor covers, the enquiry goes to that distributor; else to the
// office. The function checks everything and limits spam; nothing is written from the browser.

import { FunctionsError, httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";

export interface ContactMessageInput {
  name: string;
  phone: string;
  message: string;
  /** Optional 6-digit PIN code: finds the distributor for that area. */
  pincode?: string;
  /** Hidden field people never fill (bots do). */
  website?: string;
}

export async function submitContactMessage(input: ContactMessageInput): Promise<{ toDistributor: boolean }> {
  try {
    const call = httpsCallable<ContactMessageInput, { ok: true; toDistributor?: boolean }>(functions, "submitAreaEnquiry");
    const res = await call({
      name: input.name.trim(),
      phone: input.phone.trim(),
      message: input.message.trim(),
      pincode: input.pincode?.trim() ?? "",
      website: input.website ?? "",
    });
    return { toDistributor: res.data.toDistributor === true };
  } catch (error) {
    if (error instanceof FunctionsError && (error.code === "functions/invalid-argument" || error.code === "functions/resource-exhausted")) {
      throw new Error(error.message.replace(/\s*\[\d{3}\]$/, ""));
    }
    throw new Error("Something went wrong while sending your message. Please try again, or reach us on WhatsApp.");
  }
}
