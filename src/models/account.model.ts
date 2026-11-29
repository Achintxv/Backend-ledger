import { Schema, model, type HydratedDocument, type Types } from "mongoose";

export const ACCOUNT_STATUSES = ["ACTIVE", "FROZEN", "CLOSED"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export interface IAccount {
  user: Types.ObjectId;
  status: AccountStatus;
  currency: string;
  /**
   * Cached balance in minor units (paise). The ledger is the source of truth;
   * this field is updated inside the same DB transaction as the ledger entries
   * and is verified against the ledger by the reconciliation service.
   */
  balance: number;
  createdAt: Date;
  updatedAt: Date;
}

export type AccountDocument = HydratedDocument<IAccount>;

const accountSchema = new Schema<IAccount>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "user",
      required: [true, "Account must be associated with a user"],
    },
    status: {
      type: String,
      enum: { values: ACCOUNT_STATUSES, message: "Status must be ACTIVE, FROZEN or CLOSED" },
      default: "ACTIVE",
    },
    currency: { type: String, required: true, default: "INR", uppercase: true, trim: true },
    balance: {
      type: Number,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Balance must be an integer number of minor units",
      },
    },
  },
  { timestamps: true },
);

accountSchema.index({ user: 1, status: 1 });

export const AccountModel = model<IAccount>("account", accountSchema);
