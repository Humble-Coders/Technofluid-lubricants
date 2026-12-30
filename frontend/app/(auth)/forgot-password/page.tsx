// File: frontend/app/(auth)/forgot-password/page.tsx
"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

import { Button } from "@/app/(auth)/_components/button";
import { Input } from "@/app/(auth)/_components/input";
import { requestPasswordReset } from "@/lib/api/auth";
import { logError } from "@/lib/log";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** "Forgot password?": emails a link to choose a new password. */
export default function ForgotPasswordPage() {
  // The email can come from the login form (?email=…), read on the client.
  return (
    <Suspense fallback={null}>
      <ForgotPasswordForm />
    </Suspense>
  );
}

function ForgotPasswordForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [fieldError, setFieldError] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) {
      setFieldError("Enter a valid email address.");
      return;
    }
    setIsLoading(true);
    setError("");
    try {
      await requestPasswordReset(value);
      setSentTo(value);
    } catch (e) {
      logError("Password reset request failed", e);
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-surface p-6 shadow-xl sm:p-8">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brandRed via-brandOrange to-[#f4c9a0]" />
      <div className="mb-6 space-y-1 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-textPrimary">Forgot password?</h1>
        <p className="text-sm text-textSecondary">
          {sentTo ? "Check your email" : "We'll email you a link to choose a new one"}
        </p>
      </div>

      {sentTo ? (
        <div className="space-y-4">
          <p className="rounded-lg border border-brandOrange/20 bg-brandOrange/5 px-4 py-3 text-sm text-textPrimary">
            If <span className="font-medium">{sentTo}</span> has an account, a reset link is on its way. It works for 1 hour. Check your spam folder if you don&apos;t see it.
          </p>
          <p className="text-sm text-textSecondary">
            No email? Ask Technofluid to set a new password for you.
          </p>
          <button type="button" onClick={() => setSentTo(null)} className="text-sm font-medium text-accent">
            Send again
          </button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <Input
            id="email"
            name="email"
            type="email"
            label="Email"
            placeholder="you@company.com"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFieldError("");
              setError("");
            }}
            error={fieldError}
          />
          {error && (
            <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>
          )}
          <Button type="submit" isLoading={isLoading} disabled={!email.trim()}>
            Send reset link
          </Button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-textSecondary">
        <Link href="/login" className="font-medium text-accent">
          Back to login
        </Link>
      </p>
    </section>
  );
}
