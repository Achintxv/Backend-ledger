const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
  {
    fromAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "account",
      required: [true, "Transaction must be associated with a from account"],
      index: true,
    },
    toAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "account",
      required: [true, "Transaction must be associated with a to account"],
      index: true,
    },
    operation: {
        type: String,
        enum: {
            values: ["TRANSFER", "INITIAL_FUND"],
            message: "Invalid transaction operation"
        },
        default: "TRANSFER",
        required: true
    },
    status: {
      type: String,
      enum: {
        values: ["PENDING", "COMPLETED", "FAILED", "REVERSED"],
        message: "Status can be either PENDING, COMPLETED, FAILED OR REVERSED",
      },
      default: "PENDING",
    },
    amount: {
      type: Number,
      required: [true, "Amount is required for creating a transaction"],
      min: [0.01, "Transaction amount must be greater than zero"],
      validate: {
          validator: function(value) {
              return Number.isFinite(value) &&
                  Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
          },
          message: "Transaction amount can have maximum two decimal places"
      }
    },
    idempotencyKey: {
      type: String,
      required: [
        true,
        "Idempotency key is required for creating a transaction",
      ],
      index: true,
      unique: true,
      immutable: true
    },
  },
  {
    timestamps: true,
  },
);

// Helpful index for finding transactions belonging to an account
transactionSchema.index({ fromAccount: 1, createdAt: -1 });
transactionSchema.index({ toAccount: 1, createdAt: -1 });

const transactionModel = mongoose.model("transaction", transactionSchema)
module.exports = transactionModel