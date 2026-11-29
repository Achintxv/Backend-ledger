import { app } from "./app";
import { connectToDB, disconnectDB } from "./config/db";
import { env } from "./config/env";
import { failStalePending } from "./services/transfer.service";
import { logger } from "./utils/logger";

async function main(): Promise<void> {
  await connectToDB();

  const server = app.listen(env.PORT, () => logger.info(`Server is running on port ${env.PORT}`));

  // Crash recovery: fail transactions stuck in PENDING (see failStalePending).
  const sweeper = setInterval(() => {
    failStalePending(env.PENDING_TIMEOUT_MS)
      .then((n) => {
        if (n > 0) logger.warn({ count: n }, "Marked stale PENDING transactions as FAILED");
      })
      .catch((err: unknown) => logger.error({ err }, "Stale-PENDING sweep failed"));
  }, 60_000);
  sweeper.unref();

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down");
    clearInterval(sweeper);
    // Stop accepting connections, let in-flight requests (and their DB transactions) finish.
    server.close(() => {
      disconnectDB()
        .catch((err: unknown) => logger.error({ err }, "Error during disconnect"))
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

process.on("unhandledRejection", (reason) => logger.error({ reason }, "Unhandled promise rejection"));

main().catch((err: unknown) => {
  logger.fatal({ err }, "Server startup failed");
  console.error("Server startup failed:", err);
  process.exit(1);
});
