// File: frontend/app/(auth)/signup/page.tsx
"use client";

import { logError } from "@/lib/log";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/app/(auth)/_components/button";
import { Input } from "@/app/(auth)/_components/input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import {
  signupSchema,
  type SignupFormInput,
} from "@/lib/validation/formSchemas";

import { auth } from "@/lib/firebase";
import { createUserWithEmailAndPassword } from "firebase/auth";
import { db } from "@/lib/firebase";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";

type UserRole = SignupFormInput["role"];

type SignupFormState = SignupFormInput;

type SignupErrors = Partial<Record<keyof SignupFormState, string>>;

const INITIAL_FORM: SignupFormState = {
  name: "",
  email: "",
  password: "",
  role: "salesperson",
};

export default function SignupPage() {
  const router = useRouter();

  const [form, setForm] = useState<SignupFormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [isLoading, setIsLoading] = useState(false);

  const isSubmitDisabled = useMemo(
    () =>
      isLoading || !form.name || !form.email || !form.password || !form.role,
    [form, isLoading],
  );

  const updateField = (field: keyof SignupFormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: "" }));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const parseResult = signupSchema.safeParse(form);
    if (!parseResult.success) {
      const fieldErrors = parseResult.error.flatten().fieldErrors;
      setErrors({
        name: fieldErrors.name?.[0],
        email: fieldErrors.email?.[0],
        password: fieldErrors.password?.[0],
      });
      return;
    }

    setIsLoading(true);

    try {
      // 🔥 STEP 1: Create Auth user
      const userCredential = await createUserWithEmailAndPassword(
        auth,
        form.email,
        form.password,
      );

      const user = userCredential.user;

      // 🔥 STEP 2: Save user in Firestore (YOUR SCHEMA)
      await setDoc(doc(db, "users", user.uid), {
        email: form.email,
        name: form.name,
        phone: "",

        role: form.role === "distributor" ? "distributor" : "salesperson",
        status: "pending",
        // Starts inactive and visible to admin lists (deleted: false); approval switches it on.
        isActive: false,
        deleted: false,

        distributorCount: 0,
        ordersCount: 0,

        createdBy: user.uid,
        approvedBy: null,
        approvedAt: null,
        lastLoginAt: null,

        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // If distributor role, also create in distributors collection
      if (form.role === "distributor") {
        await setDoc(doc(db, "distributors", user.uid), {
          email: form.email,
          name: form.name,
          phone: "",
          status: "pending",
          isActive: false,
          deleted: false,
          createdBy: user.uid,
          approvedBy: null,
          approvedAt: null,
          lastLoginAt: null,
          contactInfo: "",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      console.log("User created + saved in Firestore");

      // A new sign-up waits for the office to approve it (it can't log in until then).
      router.push("/login");
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      logError("Sign-up failed", err.code ?? "", error);

      if (err.code === "auth/email-already-in-use") {
        setErrors({ email: "Email already in use" });
      } else if (err.code === "auth/weak-password") {
        setErrors({ password: "Password should be at least 6 characters" });
      } else {
        setErrors({ email: err.message ?? "Couldn't create the account. Please try again." });
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-surface p-6 shadow-xl sm:p-8">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brandRed via-brandOrange to-[#f4c9a0]" />
      <div className="mb-6 space-y-1 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-textPrimary">
          Create account
        </h1>
        <p className="text-sm text-textSecondary">
          Start managing lubricant operations today
        </p>
      </div>

      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <Input
          id="name"
          name="name"
          type="text"
          label="Name"
          placeholder="Jane Doe"
          autoComplete="name"
          required
          value={form.name}
          onChange={(e) => updateField("name", e.target.value)}
          error={errors.name}
        />

        <Input
          id="email"
          name="email"
          type="email"
          label="Email"
          placeholder="you@company.com"
          autoComplete="email"
          required
          value={form.email}
          onChange={(e) => updateField("email", e.target.value)}
          error={errors.email}
        />

        <PasswordInput
          id="password"
          name="password"
          label="Password"
          placeholder="Create a password"
          autoComplete="new-password"
          required
          value={form.password}
          onChange={(e) => updateField("password", e.target.value)}
          error={errors.password}
        />

        <div className="space-y-2">
          <label className="block text-sm font-medium text-textPrimary">
            Role
          </label>
          <select
            className="w-full rounded-lg border border-border bg-surface px-4 py-2.5 text-sm text-textPrimary shadow-sm outline-none transition focus:border-accent focus:ring-4 focus:ring-brandOrange/20"
            value={form.role}
            onChange={(e) => updateField("role", e.target.value as UserRole)}
          >
            <option value="salesperson">Salesperson</option>
            <option value="distributor">Distributor</option>
          </select>
        </div>

        <Button type="submit" isLoading={isLoading} disabled={isSubmitDisabled}>
          Create Account
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-textSecondary">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-accent">
          Login
        </Link>
      </p>
    </section>
  );
}
