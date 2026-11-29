import { Router } from "express";
import { loginUser, logoutUser, registerUser } from "../controllers/auth.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { authLimiter } from "../middleware/rate-limit.middleware";

const router = Router();

/** POST /api/auth/register */
router.post("/register", authLimiter, registerUser);
/** POST /api/auth/login */
router.post("/login", authLimiter, loginUser);
/** POST /api/auth/logout (authenticated) */
router.post("/logout", authMiddleware, logoutUser);

export default router;
