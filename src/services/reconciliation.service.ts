import type { Types } from "mongoose";
import { AccountModel } from "../models/account.model";
import { LedgerModel } from "../models/ledger.model";

interface LedgerTotals {
  _id: Types.ObjectId;
  credits: number;
  debits: number;
}

export interface ReconciliationReport {
  totalCredits: number;
  totalDebits: number;
  /** Double-entry invariant: every debit has an equal credit, so these must match. */
  balanced: boolean;
  accountsChecked: number;
  /** Accounts whose cached balance differs from what the ledger says. Must be empty. */
  mismatches: { accountId: string; cachedBalance: number; ledgerBalance: number }[];
}

export async function reconcile(): Promise<ReconciliationReport> {
  const perAccount = await LedgerModel.aggregate<LedgerTotals>([
    {
      $group: {
        _id: "$account",
        credits: { $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", 0] } },
        debits: { $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amount", 0] } },
      },
    },
  ]);

  const ledgerNet = new Map<string, number>();
  let totalCredits = 0;
  let totalDebits = 0;
  for (const row of perAccount) {
    ledgerNet.set(row._id.toString(), row.credits - row.debits);
    totalCredits += row.credits;
    totalDebits += row.debits;
  }

  const accounts = await AccountModel.find({}, { balance: 1 }).lean();
  const mismatches: ReconciliationReport["mismatches"] = [];
  for (const account of accounts) {
    const ledgerBalance = ledgerNet.get(account._id.toString()) ?? 0;
    if (ledgerBalance !== account.balance) {
      mismatches.push({ accountId: account._id.toString(), cachedBalance: account.balance, ledgerBalance });
    }
  }

  return {
    totalCredits,
    totalDebits,
    balanced: totalCredits === totalDebits,
    accountsChecked: accounts.length,
    mismatches,
  };
}

/** The ledger-derived balance of one account (the source of truth). */
export async function getLedgerBalance(accountId: Types.ObjectId): Promise<number> {
  const rows = await LedgerModel.aggregate<{ balance: number }>([
    { $match: { account: accountId } },
    {
      $group: {
        _id: null,
        balance: { $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", { $multiply: ["$amount", -1] }] } },
      },
    },
  ]);
  return rows[0]?.balance ?? 0;
}
