import mongoose, { type ClientSession, type Types } from "mongoose";
import { AccountModel } from "../models/account.model";
import { LedgerModel } from "../models/ledger.model";
import {
  TransactionModel,
  type ITransaction,
  type TransactionDocument,
  type TransactionOperation,
} from "../models/transaction.model";
import { AppError } from "../utils/AppError";
import { isDuplicateKeyError } from "../utils/errors";
import { logger } from "../utils/logger";

export interface TransferInput {
  fromAccountId: Types.ObjectId;
  toAccountId: Types.ObjectId;
  /** Integer minor units (paise). */
  amount: number;
  currency: string;
  idempotencyKey: string;
  operation: TransactionOperation;
  initiatedBy: Types.ObjectId;
  reversalOf?: Types.ObjectId;
}

export type TransferOutcome =
  /** This request performed the transfer. */
  | { kind: "created"; transaction: TransactionDocument }
  /** The idempotency key was already used by an identical request; this is its current state. */
  | { kind: "replay"; transaction: TransactionDocument };

type SessionHook = (session: ClientSession) => Promise<void>;

interface ExecuteOptions {
  /** Runs inside the same DB transaction, just before the transaction is marked COMPLETED. */
  beforeComplete?: SessionHook;
}

/**
 * Isolation + durability settings for every money-moving transaction:
 *  - snapshot: all reads in the transaction see one consistent point in time
 *  - majority: commit is acknowledged only after a majority of replica set members have it
 */
const TXN_OPTIONS: NonNullable<Parameters<ClientSession["withTransaction"]>[1]> = {
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" },
  readPreference: "primary",
};

function assertSameRequest(existing: TransactionDocument, input: TransferInput): TransactionDocument {
  const same =
    existing.fromAccount.equals(input.fromAccountId) &&
    existing.toAccount.equals(input.toAccountId) &&
    existing.amount === input.amount &&
    existing.operation === input.operation;
  if (!same) {
    throw new AppError(409, "Idempotency key already used for a different transaction", "IDEMPOTENCY_KEY_REUSED");
  }
  return existing;
}

/**
 * Step 1: reserve the idempotency key by inserting a PENDING transaction.
 * The unique index on idempotencyKey makes this safe even when identical requests race.
 */
async function reserve(input: TransferInput): Promise<{ tx: TransactionDocument; isNew: boolean }> {
  const existing = await TransactionModel.findOne({ idempotencyKey: input.idempotencyKey });
  if (existing) return { tx: assertSameRequest(existing, input), isNew: false };

  try {
    const tx = await TransactionModel.create({
      fromAccount: input.fromAccountId,
      toAccount: input.toAccountId,
      amount: input.amount,
      currency: input.currency,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      initiatedBy: input.initiatedBy,
      reversalOf: input.reversalOf,
      status: "PENDING",
    });
    return { tx, isNew: true };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const raced = await TransactionModel.findOne({ idempotencyKey: input.idempotencyKey });
      if (raced) return { tx: assertSameRequest(raced, input), isNew: false };
    }
    throw err;
  }
}

/**
 * Step 2: the atomic part. Everything below commits together or not at all.
 *
 * Concurrency / isolation: the debit is a single conditional update
 * ({balance >= amount} + $inc). MongoDB applies it atomically per document, and two
 * overlapping transactions touching the same account conflict (WriteConflict). The driver
 * retries the loser, which then sees the winner's committed balance. So an account can never
 * be overdrawn, however many transfers race.
 */
async function postInTransaction(
  tx: TransactionDocument,
  allowOverdraft: boolean,
  beforeComplete?: SessionHook,
): Promise<void> {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // 1. Debit the sender (conditional: ACTIVE, same currency, sufficient funds)
      const debitFilter = {
        _id: tx.fromAccount,
        status: "ACTIVE" as const,
        currency: tx.currency,
        ...(allowOverdraft ? {} : { balance: { $gte: tx.amount } }),
      };

      const debit = await AccountModel.updateOne(debitFilter, { $inc: { balance: -tx.amount } }, { session });
      if (debit.matchedCount !== 1) {
        // Work out why, for a precise error message.
        const sender = await AccountModel.findById(tx.fromAccount).session(session).lean();
        if (!sender) throw new AppError(404, "Sender account not found");
        if (sender.status !== "ACTIVE") throw new AppError(400, "Sender account is not ACTIVE");
        if (sender.currency !== tx.currency) throw new AppError(400, "Currency mismatch");
        throw new AppError(400, "Insufficient balance", "INSUFFICIENT_FUNDS");
      }

      // 2. Credit the receiver
      const credit = await AccountModel.updateOne(
        { _id: tx.toAccount, status: "ACTIVE", currency: tx.currency },
        { $inc: { balance: tx.amount } },
        { session },
      );
      if (credit.matchedCount !== 1) {
        throw new AppError(400, "Receiver account is not ACTIVE or has a different currency");
      }

      // 3. Immutable double-entry ledger records (one DEBIT, one CREDIT)
      await LedgerModel.create(
        [
          { account: tx.fromAccount, transaction: tx._id, type: "DEBIT", amount: tx.amount },
          { account: tx.toAccount, transaction: tx._id, type: "CREDIT", amount: tx.amount },
        ],
        { session, ordered: true },
      );

      // 4. Operation-specific work that must be atomic with the transfer (e.g. marking the original REVERSED)
      if (beforeComplete) await beforeComplete(session);

      // 5. Mark COMPLETED. Fails if the sweeper already gave up on this transaction, which rolls everything back.
      const done = await TransactionModel.updateOne(
        { _id: tx._id, status: "PENDING" },
        { $set: { status: "COMPLETED" } },
        { session },
      );
      if (done.modifiedCount !== 1) {
        throw new AppError(409, "Transaction is no longer pending");
      }
    }, TXN_OPTIONS);
  } finally {
    await session.endSession();
  }
}

async function markFailed(tx: TransactionDocument, err: unknown): Promise<void> {
  const reason = err instanceof AppError ? err.message : "Internal error while processing transaction";
  try {
    await TransactionModel.updateOne(
      { _id: tx._id, status: "PENDING" },
      { $set: { status: "FAILED", failureReason: reason } },
    );
  } catch (markErr) {
    // The sweeper will fail it later; do not mask the original error.
    logger.error({ err: markErr, transactionId: tx._id.toString() }, "Could not mark transaction FAILED");
  }
}

export async function executeTransfer(input: TransferInput, options: ExecuteOptions = {}): Promise<TransferOutcome> {
  const { tx, isNew } = await reserve(input);
  if (!isNew) return { kind: "replay", transaction: tx };

  // Only the system funding account may go negative: it is the source of all money in the system.
  const allowOverdraft = input.operation === "INITIAL_FUND";

  try {
    await postInTransaction(tx, allowOverdraft, options.beforeComplete);
  } catch (err) {
    if (!(err instanceof AppError)) logger.error({ err, transactionId: tx._id.toString() }, "Transfer failed");
    await markFailed(tx, err);
    throw err;
  }

  const completed = await TransactionModel.findById(tx._id);
  if (!completed) throw new AppError(500, "Transaction disappeared after commit");
  return { kind: "created", transaction: completed };
}

/** Reverse a COMPLETED transfer: moves the money back and flips the original to REVERSED, atomically. */
export async function reverseTransaction(
  original: ITransaction & { _id: Types.ObjectId },
  idempotencyKey: string,
  initiatedBy: Types.ObjectId,
): Promise<TransferOutcome> {
  if (original.operation === "REVERSAL") throw new AppError(400, "A reversal cannot be reversed");
  if (original.status === "REVERSED") throw new AppError(409, "Transaction was already reversed");
  if (original.status !== "COMPLETED") throw new AppError(409, "Only COMPLETED transactions can be reversed");

  return executeTransfer(
    {
      fromAccountId: original.toAccount,
      toAccountId: original.fromAccount,
      amount: original.amount,
      currency: original.currency,
      idempotencyKey,
      operation: "REVERSAL",
      initiatedBy,
      reversalOf: original._id,
    },
    {
      beforeComplete: async (session) => {
        const flipped = await TransactionModel.updateOne(
          { _id: original._id, status: "COMPLETED" },
          { $set: { status: "REVERSED" } },
          { session },
        );
        if (flipped.modifiedCount !== 1) {
          throw new AppError(409, "Transaction is not in a reversible state");
        }
      },
    },
  );
}

/**
 * Crash recovery: a PENDING transaction that never reached COMPLETED (process died, DB hiccup)
 * would otherwise answer "still processing" forever. Money is never half-moved, because the money
 * movement and the PENDING -> COMPLETED flip commit atomically. So it is safe to fail old ones.
 */
export async function failStalePending(olderThanMs: number): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const result = await TransactionModel.updateMany(
    { status: "PENDING", createdAt: { $lt: cutoff } },
    { $set: { status: "FAILED", failureReason: "Timed out while processing" } },
  );
  return result.modifiedCount;
}
