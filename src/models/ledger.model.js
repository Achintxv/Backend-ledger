const mongoose = require("mongoose")

const ledgerSchema = new mongoose.Schema({
    account:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"account",
        required:[true, "Ledger must be associated with an account"],
        index:true,
        immutable:true
    },
    amount:{
        type:Number,
        required:[true, "Amount is required for creating a ledger entry"],
        min: [0.01, "Ledger amount must be greater than zero"],
        validate: {
            validator: function(value) {
                return Number.isFinite(value) &&
                    Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
            },
            message: "Ledger amount can have maximum two decimal places"
        },
        immutable:true
    },
    transaction:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"transaction",
        required:[true, "Ledger must be associated with a transaction"],
        index:true,
        immutable:true
    },
    type:{
        type:String,
        enum:{
            values:["CREDIT", "DEBIT"],
            message:"Type can be either CREDIT or DEBIT"
        },
        required:[true, "Ledger type is required"],
        immutable:true
    }
}, {
    timestamps: true
})

function preventLedgerModification(){
    throw new Error("Ledger entries are immutable and cannot be modified or deleted");
}


// pre means prevention (for e.g: when someone wants to remove or update the function will run)
ledgerSchema.pre('remove', preventLedgerModification)
ledgerSchema.pre('updateOne', preventLedgerModification)
ledgerSchema.pre('deleteOne', preventLedgerModification)
ledgerSchema.pre('deleteMany', preventLedgerModification)
ledgerSchema.pre('updateMany', preventLedgerModification)
ledgerSchema.pre('findOneAndUpdate', preventLedgerModification)
ledgerSchema.pre('findOneAndDelete', preventLedgerModification)
ledgerSchema.pre('findOneAndReplace', preventLedgerModification)

const ledgerModel = mongoose.model("ledger", ledgerSchema)
module.exports = ledgerModel