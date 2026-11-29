import type { UserDocument } from "../models/user.model";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: UserDocument;
      auth?: { jti: string; exp: number };
    }
  }
}

export {};
