import { AccountModel } from "../models/account.model";
import type { TransactionDocument } from "../models/transaction.model";
import { UserModel } from "../models/user.model";
import { logger } from "../utils/logger";
import { sendTransferReceivedEmail, sendTransferSentEmail } from "./email.service";

/**
 * Fire-and-forget: called AFTER the DB transaction has committed. A failing mail server
 * must never change the outcome (or the HTTP response) of a transfer that already succeeded.
 */
export function notifyTransferCompleted(tx: TransactionDocument): void {
  void (async () => {
    const accounts = await AccountModel.find({ _id: { $in: [tx.fromAccount, tx.toAccount] } }).lean();
    const from = accounts.find((a) => a._id.equals(tx.fromAccount));
    const to = accounts.find((a) => a._id.equals(tx.toAccount));
    const users = await UserModel.find({
      _id: { $in: [from?.user, to?.user].filter((id) => id !== undefined) },
    }).lean();
    const sender = users.find((u) => from && u._id.equals(from.user));
    const receiver = users.find((u) => to && u._id.equals(to.user));

    // The system account funding someone is not a customer event.
    if (sender && tx.operation !== "INITIAL_FUND") {
      await sendTransferSentEmail(sender.email, sender.name, tx.amount, tx.currency, tx.toAccount.toString());
    }
    if (receiver) {
      await sendTransferReceivedEmail(receiver.email, receiver.name, tx.amount, tx.currency, tx.fromAccount.toString());
    }
  })().catch((err: unknown) => logger.error({ err, transactionId: tx._id.toString() }, "Failed to send transfer notification"));
}
