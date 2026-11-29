import { Schema, model } from "mongoose";

export interface IBlacklistedToken {
  jti: string;
  expiresAt: Date;
}

const blacklistSchema = new Schema<IBlacklistedToken>({
  jti: { type: String, required: true, unique: true },
  // MongoDB removes the document automatically once the token would have expired anyway.
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const BlacklistModel = model<IBlacklistedToken>("tokenBlacklist", blacklistSchema);
