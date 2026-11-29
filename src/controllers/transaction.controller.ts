import type { Request, Response } from "express";
import type { Types } from "mongoose";
import { AccountModel } from "../models/account.model";
import { TransactionModel } from "../models/transaction.model";
import { initialFundsSchema, objectIdSchema, reverseSchema, transferSchema } from "../schemas";
import { notifyTransferCompleted } from "../services/notification.service";
import { reconcile } from "../services/reconciliation.service";
import { executeTransfer, reverseTransaction, type TransferOutcome } from "../services/transfer.service";
import { AppError } from "../utils/AppError";
import { serializeTransaction } from "../utils/serializers";

function currentUserId(req: Request): Types.ObjectId {
  if (!req.user) throw new AppError(401, "Unauthorized");
  return req.user._id;
}

/** Maps the result of the transfer engine to an HTTP response. */
function sendOutcome(res: Response, outcome: TransferOutcome): void {
  const transaction = serializeTransaction(outcome.transaction);

  if (outcome.kind === "created") {
    notifyTransferCompleted(outcome.transaction);
    res.status(201).json({ message: "Transaction completed successfully", transaction });
    return;
  }

  switch (outcome.transaction.status) {
    case "COMPLETED":
      res.status(200).json({ message: "Transaction already processed", transaction });
      return;
    case "PENDING":
      res.status(202).json({ message: "Transaction is still processing", transaction });
      return;
    case "FAILED":
      res.status(409).json({
        message: "Transaction previously failed. Use a new idempotency key for a new attempt.",
        reason: outcome.transaction.failureReason ?? null,
        transaction,
      });
      return;
    case "REVERSED":
      res.status(409).json({ message: "Transaction was reversed", transaction });
      return;
  }
}

/** Normal user transfer between two accounts. */
export async function createTransfer(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req);
  const { fromAccount, toAccount, amount, idempotencyKey } = transferSchema.parse(req.body);

  if (fromAccount === toAccount) throw new AppError(400, "Cannot transfer to the same account");

  // Ownership check: the sender account must belong to the logged-in user.
  const sender = await AccountModel.findOne({ _id: fromAccount, user: userId }).lean();
  if (!sender) throw new AppError(404, "Sender account not found");

  const receiver = await AccountModel.findById(toAccount).lean();
  if (!receiver) throw new AppError(404, "Receiver account not found");

  if (sender.status !== "ACTIVE" || receiver.status !== "ACTIVE") {
    throw new AppError(400, "Both accounts must be ACTIVE");
  }
  if (sender.currency !== receiver.currency) throw new AppError(400, "Both accounts must have the same currency");

  // These checks are only for fast, friendly errors. The transfer engine re-checks everything
  // atomically inside the DB transaction.
  const outcome = await executeTransfer({
    fromAccountId: sender._id,
    toAccountId: receiver._id,
    amount,
    currency: sender.currency,
    idempotencyKey,
    operation: "TRANSFER",
    initiatedBy: userId,
  });
  sendOutcome(res, outcome);
}

/** System user credits an account from the system account (the only place money is created). */
export async function createInitialFunds(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req);
  const { toAccount, amount, idempotencyKey } = initialFundsSchema.parse(req.body);

  const systemAccount = await AccountModel.findOne({ user: userId, status: "ACTIVE" }).lean();
  if (!systemAccount) throw new AppError(404, "System user account not found or inactive");

  if (systemAccount._id.toString() === toAccount) throw new AppError(400, "Cannot fund the system account from itself");

  const receiver = await AccountModel.findById(toAccount).lean();
  if (!receiver) throw new AppError(404, "Receiver account not found");
  if (receiver.status !== "ACTIVE") throw new AppError(400, "Receiver account must be ACTIVE");
  if (systemAccount.currency !== receiver.currency) throw new AppError(400, "Both accounts must have the same currency");

  const outcome = await executeTransfer({
    fromAccountId: systemAccount._id,
    toAccountId: receiver._id,
    amount,
    currency: systemAccount.currency,
    idempotencyKey,
    operation: "INITIAL_FUND",
    initiatedBy: userId,
  });
  sendOutcome(res, outcome);
}

export async function getTransaction(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req);
  const id = objectIdSchema.safeParse(req.params.transactionId);
  if (!id.success) throw new AppError(404, "Transaction not found");

  const tx = await TransactionModel.findById(id.data);
  // Only people who own one of the two accounts can see a transaction.
  const involved = tx
    ? await AccountModel.exists({ _id: { $in: [tx.fromAccount, tx.toAccount] }, user: userId })
    : null;
  if (!tx || !involved) throw new AppError(404, "Transaction not found");

  res.status(200).json({ transaction: serializeTransaction(tx) });
}

/** System user reverses a COMPLETED transaction (needs an idempotency key like any other money movement). */
export async function reverseTransactionHandler(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req);
  const id = objectIdSchema.safeParse(req.params.transactionId);
  if (!id.success) throw new AppError(404, "Transaction not found");
  const { idempotencyKey } = reverseSchema.parse(req.body);

  const original = await TransactionModel.findById(id.data).lean();
  if (!original) throw new AppError(404, "Transaction not found");

  const outcome = await reverseTransaction(original, idempotencyKey, userId);
  sendOutcome(res, outcome);
}

export async function runReconciliation(_req: Request, res: Response): Promise<void> {
  const report = await reconcile();
  res.status(report.balanced && report.mismatches.length === 0 ? 200 : 500).json(report);
}
