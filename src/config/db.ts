import mongoose from "mongoose";
import { env } from "./env";
import { logger } from "../utils/logger";
import "../models";

/** Multi-document transactions only work on a replica set or mongos. Fail early with a clear message. */
async function assertTransactionsSupported(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const hello = await db.admin().command({ hello: 1 });
  const isReplicaSet = typeof hello.setName === "string";
  const isMongos = hello.msg === "isdbgrid";
  if (!isReplicaSet && !isMongos) {
    throw new Error(
      "MongoDB is running as a standalone server, which does not support transactions. " +
      "Use MongoDB Atlas or any replica set.",
    );
  }
}

export async function connectToDB(uri: string = env.MONGO_URI): Promise<void> {
  await mongoose.connect(uri, {
    writeConcern: { w: "majority" }, // durability: acknowledged only once a majority has the write
    retryWrites: true,
    serverSelectionTimeoutMS: 10_000,
  });
  await assertTransactionsSupported();
  // Build indexes and create collections up-front so nothing is created lazily inside a transaction.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  logger.info("Connected to database");
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
}
