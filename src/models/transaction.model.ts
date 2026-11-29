import { Schema, model, type HydratedDocument, type Types } from "mongoose";

export const TRANSACTION_OPERATIONS = ["TRANSFER", "INITIAL_FUND", "REVERSAL"] as const;
export type TransactionOperation = (typeof TRANSACTION_OPERATIONS)[number];

export const TRANSACTION_STATUSES = ["PENDING", "COMPLETED", "FAILED", "REVERSED"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface ITransaction {
  fromAccount: Types.ObjectId;
  toAccount: Types.ObjectId;
  operation: TransactionOperation;
  status: TransactionStatus;
  /** Integer minor units (paise). */
  amount: number;
  currency: string;
  idempotencyKey: string;
  initiatedBy?: Types.ObjectId;
  reversalOf?: Types.ObjectId;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type TransactionDocument = HydratedDocument<ITransaction>;

const transactionSchema = new Schema<ITransaction>(
  {
    fromAccount: { type: Schema.Types.ObjectId, ref: "account", required: true, immutable: true },
    toAccount: { type: Schema.Types.ObjectId, ref: "account", required: true, immutable: true },
    operation: {
      type: String,
      enum: { values: TRANSACTION_OPERATIONS, message: "Invalid transaction operation" },
      default: "TRANSFER",
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: { values: TRANSACTION_STATUSES, message: "Invalid transaction status" },
      default: "PENDING",
    },
    amount: {
      type: Number,
      required: true,
      immutable: true,
      min: [1, "Transaction amount must be at least 1 minor unit"],
      validate: {
        validator: Number.isSafeInteger,
        message: "Transaction amount must be an integer number of minor units",
      },
    },
    currency: { type: String, required: true, immutable: true, uppercase: true },
    idempotencyKey: { type: String, required: true, unique: true, immutable: true },
    initiatedBy: { type: Schema.Types.ObjectId, ref: "user", immutable: true },
    reversalOf: { type: Schema.Types.ObjectId, ref: "transaction", immutable: true },
    failureReason: { type: String },
  },
  { timestamps: true },
);

transactionSchema.index({ fromAccount: 1, createdAt: -1 });
transactionSchema.index({ toAccount: 1, createdAt: -1 });
// Used by the stale-PENDING sweeper.
transactionSchema.index({ status: 1, createdAt: 1 });

export const TransactionModel = model<ITransaction>("transaction", transactionSchema);
