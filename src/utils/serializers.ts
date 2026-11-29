import type { Types } from "mongoose";
import type { IAccount } from "../models/account.model";
import type { ILedger } from "../models/ledger.model";
import type { ITransaction } from "../models/transaction.model";
import { formatMinor } from "./money";

type WithId<T> = T & { _id: Types.ObjectId };

export function serializeAccount(a: WithId<Pick<IAccount, "status" | "currency" | "balance" | "createdAt">>) {
  return {
    id: a._id.toString(),
    status: a.status,
    currency: a.currency,
    balance: a.balance,
    balanceFormatted: formatMinor(a.balance, a.currency),
    createdAt: a.createdAt,
  };
}

export function serializeTransaction(t: WithId<ITransaction>) {
  return {
    id: t._id.toString(),
    fromAccount: t.fromAccount.toString(),
    toAccount: t.toAccount.toString(),
    operation: t.operation,
    status: t.status,
    amount: t.amount,
    amountFormatted: formatMinor(t.amount, t.currency),
    currency: t.currency,
    idempotencyKey: t.idempotencyKey,
    reversalOf: t.reversalOf?.toString() ?? null,
    failureReason: t.failureReason ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function serializeLedgerEntry(e: WithId<ILedger>) {
  return {
    id: e._id.toString(),
    transaction: e.transaction.toString(),
    type: e.type,
    amount: e.amount,
    amountFormatted: formatMinor(e.amount),
    createdAt: e.createdAt,
  };
}
