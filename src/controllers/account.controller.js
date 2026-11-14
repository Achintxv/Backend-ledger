const accountModel = require("../models/account.model");

async function createAccountController(req, res, next) {
  try {
    const account = await accountModel.create({
      user: req.user._id,
    });

    return res.status(201).json({
      success: true,
      account,
    });
  } catch (error) {
    next(error);
  }
}

async function getUserAccountController(req, res, next) {
  try {
    const accounts = await accountModel.find({ user: req.user._id });

    return res.status(200).json({
      accounts,
    });
  } catch (error) {
    next(error);
  }
}

async function getAccountBalanceController(req, res, next) {
  try {
    const { accountId } = req.params;

    const account = await accountModel.findOne({
      _id: accountId,
      user: req.user._id,
    });
    if (!account) {
      return res.status(404).json({
        message: "Account not found", //either the account doesn't exist or the accountid is wrong
      });
    }

    const balance = await account.getBalance();

    res.status(200).json({
      accountId: account._id,
      balance,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createAccountController,
  getUserAccountController,
  getAccountBalanceController,
};
