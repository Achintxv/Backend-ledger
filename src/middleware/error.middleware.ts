import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError";
import { isDuplicateKeyError } from "../utils/errors";
import { logger } from "../utils/logger";

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.path}` });
};

// Must keep the 4-argument signature so Express recognises it as an error handler.
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      message: "Validation failed",
      errors: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
    return;
  }

  if (isDuplicateKeyError(err)) {
    res.status(409).json({ message: "Resource already exists" });
    return;
  }

  const e = err as { name?: string; status?: number; type?: string; message?: string };

  if (e.name === "ValidationError" || e.name === "CastError") {
    res.status(400).json({ message: "Invalid request data" });
    return;
  }

  // Errors raised by Express itself (e.g. malformed JSON body)
  if (typeof e.status === "number" && e.status >= 400 && e.status < 500) {
    res.status(e.status).json({
      message: e.type === "entity.parse.failed" ? "Malformed JSON body" : (e.message ?? "Bad request"),
    });
    return;
  }

  logger.error({ err, method: req.method, url: req.originalUrl }, "Unhandled error");
  res.status(500).json({ message: "Something went wrong" });
};
