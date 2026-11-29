import { Router } from "express";
import {
  createInitialFunds,
  createTransfer,
  getTransaction,
  reverseTransactionHandler,
  runReconciliation,
} from "../controllers/transaction.controller";
import { authMiddleware, authSystemUserMiddleware } from "../middleware/auth.middleware";
import { transferLimiter } from "../middleware/rate-limit.middleware";

const router = Router();

/** POST /api/transactions                          user transfer */
router.post("/", authMiddleware, transferLimiter, createTransfer);
/** POST /api/transactions/system/initial-funds     system user funds an account */
router.post("/system/initial-funds", authSystemUserMiddleware, transferLimiter, createInitialFunds);
/** GET  /api/transactions/system/reconcile         ledger vs cached balances */
router.get("/system/reconcile", authSystemUserMiddleware, runReconciliation);
/** GET  /api/transactions/:transactionId           view one transaction */
router.get("/:transactionId", authMiddleware, getTransaction);
/** POST /api/transactions/:transactionId/reverse   system user reverses a COMPLETED transfer */
router.post("/:transactionId/reverse", authSystemUserMiddleware, transferLimiter, reverseTransactionHandler);

export default router;
