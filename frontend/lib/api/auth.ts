// File: frontend/lib/api/auth.ts
import { FunctionsError, httpsCallable } from "firebase/functions";

import { functions } from "@/lib/firebase";

/**
 * "Forgot password?": asks the server to email a reset link (sent through Resend from Humble
 * Solutions' address). The server answers the same whether or not the email has an account.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  try {
    const callable = httpsCallable<{ email: string; continueUrl: string }, { ok: true }>(functions, "sendPasswordResetEmail");
    await callable({ email, continueUrl: `${window.location.origin}/login` });
  } catch (error) {
    if (error instanceof FunctionsError) {
      if (error.code === "functions/internal") throw new Error("Couldn't reach the server. Please try again.");
      throw new Error(error.message.replace(/\s*\[\d{3}\]$/, ""));
    }
    throw new Error("Couldn't reach the server. Please try again.");
  }
}
