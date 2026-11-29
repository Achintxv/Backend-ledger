import type { Request, Response } from "express";
import { Types } from "mongoose";
import { env } from "../config/env";
import { AccountModel } from "../models/account.model";
import { LedgerModel } from "../models/ledger.model";
import { accountStatusSchema, objectIdSchema, paginationSchema } from "../schemas";
import { AppError } from "../utils/AppError";
import { serializeAccount, serializeLedgerEntry } from "../utils/serializers";

function currentUserId(req: Request) {
  if (!req.user) throw new AppError(401, "Unauthorized");
  return req.user._id;
}

export async function createAccount(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req);

  const openAccounts = await AccountModel.countDocuments({ user: userId, status: { $ne: "CLOSED" } });
  if (openAccounts >= env.MAX_ACCOUNTS_PER_USER) {
    throw new AppError(400, `You can have at most ${env.MAX_ACCOUNTS_PER_USER} open accounts`);
  }

  const account = await AccountModel.create({ user: userId });
  res.status(201).json({ success: true, account: serializeAccount(account) });
}

export async function listAccounts(req: Request, res: Response): Promise<void> {
  const accounts = await AccountModel.find({ user: currentUserId(req) }).sort({ _id: 1 }).lean();
  res.status(200).json({ accounts: accounts.map(serializeAccount) });
}

async function findOwnedAccount(req: Request, rawId: string) {
  const accountId = objectIdSchema.safeParse(rawId);
  // Same 404 for "bad id", "missing" and "someone else's": never reveal which accounts exist.
  if (!accountId.success) throw new AppError(404, "Account not found");
  const account = await AccountModel.findOne({ _id: accountId.data, user: currentUserId(req) });
  if (!account) throw new AppError(404, "Account not found");
  return account;
}

export async function getAccountBalance(req: Request, res: Response): Promise<void> {
  const account = await findOwnedAccount(req, req.params.accountId as string);
  const view = serializeAccount(account);
  res.status(200).json({
    accountId: view.id,
    currency: view.currency,
    balance: view.balance,
    balanceFormatted: view.balanceFormatted,
  });
}

/** Ledger entries for one account, newest first, cursor-paginated. */
export async function getAccountStatement(req: Request, res: Response): Promise<void> {
  const account = await findOwnedAccount(req, req.params.accountId as string);
  const { limit, cursor } = paginationSchema.parse(req.query);

  const filter = cursor
    ? { account: account._id, _id: { $lt: new Types.ObjectId(cursor) } }
    : { account: account._id };

  const rows = await LedgerModel.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  res.status(200).json({
    accountId: account._id.toString(),
    entries: page.map(serializeLedgerEntry),
    nextCursor: hasMore ? page[page.length - 1]?._id.toString() : null,
  });
}

/** Owner closes their own account. Only allowed when the balance is exactly zero. */
export async function closeAccount(req: Request, res: Response): Promise<void> {
  const account = await findOwnedAccount(req, req.params.accountId as string);
  if (account.status === "CLOSED") throw new AppError(409, "Account is already closed");
  if (account.balance !== 0) throw new AppError(400, "Account balance must be zero before closing");

  // The balance: 0 condition is re-checked atomically so a concurrent deposit cannot slip through.
  const result = await AccountModel.updateOne(
    { _id: account._id, status: { $ne: "CLOSED" }, balance: 0 },
    { $set: { status: "CLOSED" } },
  );
  if (result.matchedCount !== 1) throw new AppError(409, "Account changed while closing, please retry");

  res.status(200).json({ message: "Account closed" });
}

/** System users freeze / unfreeze accounts. A CLOSED account can never be reopened. */
export async function setAccountStatus(req: Request, res: Response): Promise<void> {
  const accountId = objectIdSchema.safeParse(req.params.accountId);
  if (!accountId.success) throw new AppError(404, "Account not found");
  const { status } = accountStatusSchema.parse(req.body);

  const result = await AccountModel.updateOne(
    { _id: accountId.data, status: { $ne: "CLOSED" } },
    { $set: { status } },
  );
  if (result.matchedCount !== 1) throw new AppError(404, "Account not found or already closed");

  res.status(200).json({ message: `Account status set to ${status}` });
}
