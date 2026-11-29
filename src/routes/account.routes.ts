import { Router } from "express";
import {
  closeAccount,
  createAccount,
  getAccountBalance,
  getAccountStatement,
  listAccounts,
  setAccountStatus,
} from "../controllers/account.controller";
import { authMiddleware, authSystemUserMiddleware } from "../middleware/auth.middleware";

const router = Router();

/** POST /api/accounts            create an account */
router.post("/", authMiddleware, createAccount);
/** GET  /api/accounts            list my accounts */
router.get("/", authMiddleware, listAccounts);
/** GET  /api/accounts/balance/:accountId */
router.get("/balance/:accountId", authMiddleware, getAccountBalance);
/** GET  /api/accounts/:accountId/statement?limit=20&cursor=<id> */
router.get("/:accountId/statement", authMiddleware, getAccountStatement);
/** POST /api/accounts/:accountId/close   (balance must be zero) */
router.post("/:accountId/close", authMiddleware, closeAccount);
/** PATCH /api/accounts/:accountId/status  (system user: ACTIVE | FROZEN) */
router.patch("/:accountId/status", authSystemUserMiddleware, setAccountStatus);

export default router;
