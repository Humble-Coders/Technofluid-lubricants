// File: frontend/lib/validation/formSchemas.ts
import { z } from "zod";

import { EMAIL_ERROR, MOBILE_ERROR, isValidEmail, isValidMobile } from "@/lib/validation/contact";

const email = z.string().trim().refine(isValidEmail, EMAIL_ERROR);

export const loginSchema = z.object({
  email,
  password: z.string().trim().min(1, "Password is required."),
});

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Name is required."),
  email,
  password: z
    .string()
    .trim()
    .min(6, "Password should be at least 6 characters."),
  role: z.enum(["salesperson", "distributor"]),
});

export const createStaffSchema = z.object({
  name: z.string().trim().min(1, "Name is required."),
  phone: z.string().trim().min(1, "Mobile number is required.").refine(isValidMobile, MOBILE_ERROR),
  email,
});

export type LoginFormInput = z.infer<typeof loginSchema>;
export type SignupFormInput = z.infer<typeof signupSchema>;
export type CreateStaffFormInput = z.infer<typeof createStaffSchema>;
