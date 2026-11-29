import type { Request, RequestHandler } from "express";
import { BlacklistModel } from "../models/blacklist.model";
import { UserModel } from "../models/user.model";
import { AppError } from "../utils/AppError";
import { AUTH_COOKIE, verifyAccessToken } from "../utils/security";

function extractToken(req: Request): string | undefined {
  const cookieToken = req.cookies?.[AUTH_COOKIE];
  if (typeof cookieToken === "string" && cookieToken) return cookieToken;

  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const bearer = header.slice("Bearer ".length).trim();
    if (bearer) return bearer;
  }
  return undefined;
}

async function authenticate(req: Request, requireSystemUser: boolean): Promise<void> {
  const token = extractToken(req);
  if (!token) throw new AppError(401, "Unauthorized access, token is missing");

  // Cheap signature/expiry check first, DB lookups only for tokens that are otherwise valid.
  const payload = verifyAccessToken(token);
  if (!payload) throw new AppError(401, "Unauthorized access, token is invalid");

  if (await BlacklistModel.exists({ jti: payload.jti })) {
    throw new AppError(401, "Unauthorized access, token is invalid");
  }

  const query = UserModel.findById(payload.userId);
  if (requireSystemUser) query.select("+systemUser");
  const user = await query;
  if (!user) throw new AppError(401, "User no longer exists");

  if (requireSystemUser && user.systemUser !== true) {
    throw new AppError(403, "Forbidden access, system user only");
  }

  req.user = user;
  req.auth = { jti: payload.jti, exp: payload.exp };
}

// Express 5 forwards rejected promises to the error handler, so no try/catch is needed here.
export const authMiddleware: RequestHandler = async (req, _res, next) => {
  await authenticate(req, false);
  next();
};

export const authSystemUserMiddleware: RequestHandler = async (req, _res, next) => {
  await authenticate(req, true);
  next();
};
