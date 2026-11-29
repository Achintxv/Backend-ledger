import bcrypt from "bcryptjs";
import type { Request, Response } from "express";
import { BlacklistModel } from "../models/blacklist.model";
import { UserModel, type UserDocument } from "../models/user.model";
import { loginSchema, registerSchema } from "../schemas";
import { sendRegistrationEmail } from "../services/email.service";
import { AppError } from "../utils/AppError";
import { logger } from "../utils/logger";
import {
  AUTH_COOKIE,
  BCRYPT_ROUNDS,
  authCookieOptions,
  authCookieOptionsWithExpiry,
  signAccessToken,
} from "../utils/security";

function publicUser(user: UserDocument) {
  return { _id: user._id.toString(), email: user.email, name: user.name };
}

function startSession(res: Response, user: UserDocument): string {
  const token = signAccessToken(user._id.toString());
  res.cookie(AUTH_COOKIE, token, authCookieOptionsWithExpiry());
  return token;
}

// Compared against when the email is unknown, so "no such user" and "wrong password" take the same time.
let dummyHash: string | undefined;
async function getDummyHash(): Promise<string> {
  const hash: string = dummyHash ?? (await bcrypt.hash("not-a-real-password", BCRYPT_ROUNDS));
  dummyHash = hash;
  return hash;
}

export async function registerUser(req: Request, res: Response): Promise<void> {
  const { name, email, password } = registerSchema.parse(req.body);

  // A duplicate email raises a unique-index error (E11000), which the error handler turns into a 409.
  const user = await UserModel.create({ name, email, password });
  const token = startSession(res, user);

  // Never let a mail failure turn a successful registration into an error response.
  void sendRegistrationEmail(user.email, user.name).catch((err: unknown) =>
    logger.error({ err }, "Failed to send registration email"),
  );

  res.status(201).json({ user: publicUser(user), token });
}

export async function loginUser(req: Request, res: Response): Promise<void> {
  const { email, password } = loginSchema.parse(req.body);

  const user = await UserModel.findOne({ email }).select("+password");
  const valid = user ? await user.comparePassword(password) : await bcrypt.compare(password, await getDummyHash());

  if (!user || !valid) throw new AppError(401, "Email or password is invalid");

  const token = startSession(res, user);
  res.status(200).json({ user: publicUser(user), token });
}

export async function logoutUser(req: Request, res: Response): Promise<void> {
  if (req.auth) {
    // Store only the token id, and only until the token would have expired anyway (TTL index).
    await BlacklistModel.updateOne(
      { jti: req.auth.jti },
      { $setOnInsert: { jti: req.auth.jti, expiresAt: new Date(req.auth.exp * 1000) } },
      { upsert: true },
    );
  }
  res.clearCookie(AUTH_COOKIE, authCookieOptions());
  res.status(200).json({ message: "User logged out successfully" });
}
