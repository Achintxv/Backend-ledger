import { rateLimit } from "express-rate-limit";
import { isTest } from "../config/env";

const base = {
  standardHeaders: "draft-7" as const,
  legacyHeaders: false,
  skip: () => isTest,
};

/** Brute-force protection for login / register. */
export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: { message: "Too many attempts, please try again later" },
});

/** Throttle money-moving endpoints. */
export const transferLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 30,
  message: { message: "Too many transfer requests, please slow down" },
});

export const generalLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 600,
  message: { message: "Too many requests, please try again later" },
});
