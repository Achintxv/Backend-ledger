const transactionModel = require("../models/transaction.model");
const ledgerModel = require("../models/ledger.model");
const accountModel = require("../models/account.model");
const emailService = require("../services/email.service");
const mongoose = require("mongoose");


// Validate transaction amount
function isValidAmount(amount) {
    return (
        typeof amount === "number" &&
        Number.isFinite(amount) &&
        amount > 0 &&
        Math.abs(amount * 100 - Math.round(amount * 100)) < 0.000001
    );
}


// Handle an already existing idempotency key
function handleExistingTransaction(res, existingTransaction, requestData) {

    // Check whether the same key is being reused for a different request
    const isSameRequest =
        existingTransaction.fromAccount.toString() === requestData.fromAccount.toString() &&
        existingTransaction.toAccount.toString() === requestData.toAccount.toString() &&
        existingTransaction.amount === requestData.amount &&
        existingTransaction.operation === requestData.operation;

    if (!isSameRequest) {
        res.status(409).json({
            message: "Idempotency key already used for a different transaction"
        });

        return true;
    }

    switch (existingTransaction.status) {

        case "COMPLETED":
            res.status(200).json({
                message: "Transaction already processed",
                transaction: existingTransaction
            });
            return true;

        case "PENDING":
            res.status(202).json({
                message: "Transaction is still processing",
                transactionId: existingTransaction._id
            });
            return true;

        case "FAILED":
            res.status(409).json({
                message: "Transaction previously failed. Please use a new idempotency key for a new transaction."
            });
            return true;

        case "REVERSED":
            res.status(409).json({
                message: "Transaction was reversed. Please use a new idempotency key for a new transaction."
            });
            return true;

        default:
            res.status(500).json({
                message: "Unknown transaction status"
            });
            return true;
    }
}


// Process debit and credit entries inside a MongoDB transaction
async function processLedgerTransfer(transaction, fromAccount, toAccount) {

    const session = await mongoose.startSession();

    try {

        await session.withTransaction(async () => {

            // Update sender account to create a write lock
            const senderUpdate = await accountModel.updateOne(
                {
                    _id: fromAccount._id,
                    status: "ACTIVE"
                },
                {
                    $inc: { balanceVersion: 1 }
                },
                { session }
            );

            if (senderUpdate.matchedCount !== 1) {
                throw new Error("Sender account is not ACTIVE");
            }


            // Update receiver account to create a write lock
            const receiverUpdate = await accountModel.updateOne(
                {
                    _id: toAccount._id,
                    status: "ACTIVE"
                },
                {
                    $inc: { balanceVersion: 1 }
                },
                { session }
            );

            if (receiverUpdate.matchedCount !== 1) {
                throw new Error("Receiver account is not ACTIVE");
            }


            // Calculate sender balance inside the transaction
            const balance = await fromAccount.getBalance(session);

            if (balance < transaction.amount) {
                const error = new Error("Insufficient balance");
                error.statusCode = 400;
                throw error;
            }


            // Create DEBIT ledger entry
            await ledgerModel.create([{
                account: fromAccount._id,
                amount: transaction.amount,
                transaction: transaction._id,
                type: "DEBIT"
            }], { session });


            // Create CREDIT ledger entry
            await ledgerModel.create([{
                account: toAccount._id,
                amount: transaction.amount,
                transaction: transaction._id,
                type: "CREDIT"
            }], { session });


            // Mark transaction as COMPLETED
            await transactionModel.updateOne(
                {
                    _id: transaction._id,
                    status: "PENDING"
                },
                {
                    $set: { status: "COMPLETED" }
                },
                { session }
            );

        });

        // withTransaction commits automatically after successful callback
        return true;

    } finally {

        await session.endSession();

    }
}


// Create a transaction and process it
async function createAndProcessTransaction({
    req,
    res,
    fromAccount,
    toAccount,
    amount,
    idempotencyKey,
    operation,
    sendEmail = false
}) {

    const requestData = {
        fromAccount: fromAccount._id,
        toAccount: toAccount._id,
        amount,
        operation
    };

    // Check idempotency before creating a new transaction
    const existingTransaction = await transactionModel.findOne({
        idempotencyKey
    });

    if (existingTransaction) {

        return handleExistingTransaction(
            res,
            existingTransaction,
            requestData
        );
    }


    let transaction;

    try {

        // Reserve the idempotency key by creating a PENDING transaction
        try {

            transaction = await transactionModel.create({
                fromAccount: fromAccount._id,
                toAccount: toAccount._id,
                amount,
                idempotencyKey,
                operation,
                status: "PENDING"
            });

        } catch (error) {

            // Another request may have inserted the same key simultaneously
            if (error.code === 11000) {

                const existing = await transactionModel.findOne({
                    idempotencyKey
                });

                if (existing) {
                    return handleExistingTransaction(
                        res,
                        existing,
                        requestData
                    );
                }
            }

            throw error;
        }


        // Perform the actual financial transaction
        await processLedgerTransfer(
            transaction,
            fromAccount,
            toAccount
        );


        // Fetch the updated transaction
        const completedTransaction = await transactionModel.findById(
            transaction._id
        );


        // Send email only after successful database commit
        if (sendEmail) {

            await emailService.sendTransacationEmail(
                req.user.email,
                req.user.name,
                amount,
                toAccount._id
            );

        }


        return res.status(201).json({
            message: "Transaction completed successfully",
            transaction: completedTransaction
        });


    } catch (error) {

        console.error("Transaction error:", error);


        // Mark transaction FAILED outside the aborted transaction
        if (transaction) {

            await transactionModel.updateOne(
                {
                    _id: transaction._id,
                    status: "PENDING"
                },
                {
                    $set: { status: "FAILED" }
                }
            );

        }


        return res.status(error.statusCode || 500).json({
            message: error.statusCode
                ? error.message
                : "Transaction could not be completed. Please try again."
        });

    }
}


// NORMAL USER TRANSFER
async function createTransaction(req, res) {

    try {

        const {
            fromAccount,
            toAccount,
            amount,
            idempotencyKey
        } = req.body;


        // 1. Validate request
        if (
            !fromAccount ||
            !toAccount ||
            amount === undefined ||
            !idempotencyKey
        ) {
            return res.status(400).json({
                message: "fromAccount, toAccount, amount and idempotencyKey are required"
            });
        }


        if (
            !mongoose.isValidObjectId(fromAccount) ||
            !mongoose.isValidObjectId(toAccount)
        ) {
            return res.status(400).json({
                message: "Invalid account ID"
            });
        }


        if (!isValidAmount(amount)) {
            return res.status(400).json({
                message: "Amount must be greater than zero and have maximum two decimal places"
            });
        }


        if (
            typeof idempotencyKey !== "string" ||
            !idempotencyKey.trim() ||
            idempotencyKey.trim().length > 128
        ) {
            return res.status(400).json({
                message: "A valid idempotency key is required"
            });
        }


        // 2. Find sender account belonging to logged-in user
        const senderAccount = await accountModel.findOne({
            _id: fromAccount,
            user: req.user._id
        });


        if (!senderAccount) {
            return res.status(404).json({
                message: "Sender account not found"
            });
        }


        // 3. Find receiver account
        const receiverAccount = await accountModel.findById(toAccount);


        if (!receiverAccount) {
            return res.status(404).json({
                message: "Receiver account not found"
            });
        }


        // 4. Check account status
        if (
            senderAccount.status !== "ACTIVE" ||
            receiverAccount.status !== "ACTIVE"
        ) {
            return res.status(400).json({
                message: "Both accounts must be ACTIVE"
            });
        }


        // 5. Check currency
        if (senderAccount.currency !== receiverAccount.currency) {
            return res.status(400).json({
                message: "Both accounts must have the same currency"
            });
        }


        // 6. Process transaction
        return await createAndProcessTransaction({
            req,
            res,
            fromAccount: senderAccount,
            toAccount: receiverAccount,
            amount,
            idempotencyKey: idempotencyKey.trim(),
            operation: "TRANSFER",
            sendEmail: true
        });

    } catch (error) {

        console.error("Create transaction error:", error);

        return res.status(500).json({
            message: "Something went wrong while processing transaction"
        });

    }
}


// INITIAL FUNDING FROM SYSTEM USER
async function createInitialFundsTransaction(req, res) {

    try {

        const {
            toAccount,
            amount,
            idempotencyKey
        } = req.body;


        // 1. Validate request
        if (
            !toAccount ||
            amount === undefined ||
            !idempotencyKey
        ) {
            return res.status(400).json({
                message: "toAccount, amount and idempotencyKey are required"
            });
        }


        if (!mongoose.isValidObjectId(toAccount)) {
            return res.status(400).json({
                message: "Invalid receiver account ID"
            });
        }


        if (!isValidAmount(amount)) {
            return res.status(400).json({
                message: "Amount must be greater than zero and have maximum two decimal places"
            });
        }


        if (
            typeof idempotencyKey !== "string" ||
            !idempotencyKey.trim() ||
            idempotencyKey.trim().length > 128
        ) {
            return res.status(400).json({
                message: "A valid idempotency key is required"
            });
        }


        // 2. Find system user's account
        const systemAccount = await accountModel.findOne({
            user: req.user._id,
            status: "ACTIVE"
        });


        if (!systemAccount) {
            return res.status(404).json({
                message: "System user account not found or inactive"
            });
        }


        // 3. Find receiver account
        const receiverAccount = await accountModel.findById(toAccount);


        if (!receiverAccount) {
            return res.status(404).json({
                message: "Receiver account not found"
            });
        }


        if (receiverAccount.status !== "ACTIVE") {
            return res.status(400).json({
                message: "Receiver account must be ACTIVE"
            });
        }

        if (systemAccount.currency !== receiverAccount.currency) {
            return res.status(400).json({
                message: "Both accounts must have the same currency"
            });
        }


        // 4. Process initial funding
        return await createAndProcessTransaction({
            req,
            res,
            fromAccount: systemAccount,
            toAccount: receiverAccount,
            amount,
            idempotencyKey: idempotencyKey.trim(),
            operation: "INITIAL_FUND",
            sendEmail: false
        });

    } catch (error) {

        console.error("Initial funding error:", error);

        return res.status(500).json({
            message: "Something went wrong while processing initial funds"
        });

    }
}


module.exports = {
    createTransaction,
    createInitialFundsTransaction
};
