import { Schema, model, type HydratedDocument, type Types } from "mongoose";

export const LEDGER_TYPES = ["CREDIT", "DEBIT"] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export interface ILedger {
  account: Types.ObjectId;
  transaction: Types.ObjectId;
  type: LedgerType;
  /** Always a positive integer in minor units (paise). */
  amount: number;
  createdAt: Date;
}

export type LedgerDocument = HydratedDocument<ILedger>;

const ledgerSchema = new Schema<ILedger>(
  {
    account: { type: Schema.Types.ObjectId, ref: "account", required: true, immutable: true },
    transaction: { type: Schema.Types.ObjectId, ref: "transaction", required: true, immutable: true },
    type: { type: String, enum: LEDGER_TYPES, required: true, immutable: true },
    amount: {
      type: Number,
      required: true,
      immutable: true,
      min: [1, "Ledger amount must be at least 1 minor unit"],
      validate: {
        validator: Number.isSafeInteger,
        message: "Ledger amount must be an integer number of minor units",
      },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A transaction can post exactly one DEBIT and one CREDIT, never twice.
ledgerSchema.index({ transaction: 1, type: 1 }, { unique: true });
// Account statements, newest first.
ledgerSchema.index({ account: 1, _id: -1 });

function blockMutation(): never {
  throw new Error("Ledger entries are immutable and cannot be modified or deleted");
}

// Application-level immutability. For real protection also give the app's DB user
// insert/find-only privileges on this collection (see README).
ledgerSchema.pre(
  [
    "updateOne",
    "updateMany",
    "deleteOne",
    "deleteMany",
    "findOneAndUpdate",
    "findOneAndDelete",
    "findOneAndReplace",
    "replaceOne",
  ],
  blockMutation,
);
ledgerSchema.pre("deleteOne", { document: true, query: false }, blockMutation);
ledgerSchema.pre("save", function () {
  if (!this.isNew) blockMutation();
});

export const LedgerModel = model<ILedger>("ledger", ledgerSchema);
