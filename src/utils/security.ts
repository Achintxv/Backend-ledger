import { randomUUID } from "node:crypto";
import type { CookieOptions } from "express";
import jwt from "jsonwebtoken";
import { env, isProd, isTest } from "../config/env";

// Low cost in tests keeps the suite fast; 12 in real environments.
export const BCRYPT_ROUNDS = isTest ? 4 : 12;

export const AUTH_COOKIE = "token";

export interface AccessTokenPayload {
  userId: string;
  jti: string;
  exp: number;
}

export function signAccessToken(userId: string): string {
  return jwt.sign({}, env.JWT_SECRET, {
    algorithm: "HS256",
    subject: userId,
    jwtid: randomUUID(),
    expiresIn: env.JWT_EXPIRES_IN_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
    if (typeof decoded === "string") return null;
    const { sub, jti, exp } = decoded;
    if (typeof sub !== "string" || typeof jti !== "string" || typeof exp !== "number") return null;
    return { userId: sub, jti, exp };
  } catch {
    return null;
  }
}

export function authCookieOptions(): CookieOptions {
  return {
    httpOnly: true, // not readable from JavaScript (XSS)
    secure: isProd, // HTTPS only in production
    sameSite: "strict", // not sent on cross-site requests (CSRF)
    path: "/",
  };
}

export function authCookieOptionsWithExpiry(): CookieOptions {
  return { ...authCookieOptions(), maxAge: env.JWT_EXPIRES_IN_SECONDS * 1000 };
}
