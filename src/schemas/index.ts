import { z } from "zod";
import { env } from "../config/env";
import { ACCOUNT_STATUSES } from "../models/account.model";

export const objectIdSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid id")
  .transform((v) => v.toLowerCase());

const emailSchema = z.string().trim().toLowerCase().email("Invalid email address").max(254);

// bcrypt only uses the first 72 bytes, so cap the length instead of silently truncating.
const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters");

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(72),
});

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, "idempotencyKey must be at least 8 characters (use a UUID)")
  .max(128);

/** Amounts are integers in minor units (paise). 1050 = INR 10.50 */
const amountSchema = z
  .number({ invalid_type_error: "amount must be a number (integer, in paise)" })
  .int("amount must be an integer number of paise")
  .positive()
  .max(env.MAX_TRANSFER_MINOR, `amount exceeds the per-transaction limit of ${env.MAX_TRANSFER_MINOR} paise`);

export const transferSchema = z.object({
  fromAccount: objectIdSchema,
  toAccount: objectIdSchema,
  amount: amountSchema,
  idempotencyKey: idempotencyKeySchema,
});

export const initialFundsSchema = z.object({
  toAccount: objectIdSchema,
  amount: amountSchema,
  idempotencyKey: idempotencyKeySchema,
});

export const reverseSchema = z.object({ idempotencyKey: idempotencyKeySchema });

export const accountStatusSchema = z.object({ status: z.enum(ACCOUNT_STATUSES) });

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: objectIdSchema.optional(),
});
