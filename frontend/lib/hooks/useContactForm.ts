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
  return errors;
}

export function useContactForm() {
  const [status, setStatus] = useState<ContactFormStatus>("idle");
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});

  async function submit(input: ContactMessageInput): Promise<boolean> {
    const errors = validateContactInput(input);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return false;
    }
    setStatus("submitting");
    try {
      await submitContactMessage(input);
      setStatus("success");
      return true;
    } catch {
      setStatus("error");
      return false;
    }
  }

  function reset() {
    setStatus("idle");
    setFieldErrors({});
  }

  return { status, fieldErrors, submit, reset };
}
