// File: frontend/lib/hooks/useContactForm.ts
"use client";

import { MOBILE_ERROR, isValidMobile } from "@/lib/validation/contact";
import { useState } from "react";
import {
  submitContactMessage,
  type ContactMessageInput,
} from "@/lib/services/contactService";

export type ContactFormStatus = "idle" | "submitting" | "success" | "error";

export interface ContactFieldErrors {
  name?: string;
  phone?: string;
  message?: string;
  pincode?: string;
}

export function validateContactInput(
  input: ContactMessageInput,
): ContactFieldErrors {
  const errors: ContactFieldErrors = {};
  if (input.name.trim().length < 2) {
    errors.name = "Please enter your name.";
  }
  if (!isValidMobile(input.phone)) {
    errors.phone = MOBILE_ERROR;
  }
  if (input.message.trim().length < 5) {
    errors.message = "Please write a short message.";
  }
  if (input.pincode?.trim() && !/^[1-9]\d{5}$/.test(input.pincode.trim())) {
    errors.pincode = "Enter a 6-digit PIN code, or leave it empty.";
  }
  return errors;
}

export function useContactForm() {
  const [status, setStatus] = useState<ContactFormStatus>("idle");
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // True when the enquiry went to the distributor for the visitor's PIN code.
  const [toDistributor, setToDistributor] = useState(false);

  async function submit(input: ContactMessageInput): Promise<boolean> {
    const errors = validateContactInput(input);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return false;
    }
    setStatus("submitting");
    setErrorMessage(null);
    try {
      const res = await submitContactMessage(input);
      setToDistributor(res.toDistributor);
      setStatus("success");
      return true;
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : null);
      setStatus("error");
      return false;
    }
  }

  function reset() {
    setStatus("idle");
    setErrorMessage(null);
    setToDistributor(false);
    setFieldErrors({});
  }

  return { status, fieldErrors, errorMessage, toDistributor, submit, reset };
}
