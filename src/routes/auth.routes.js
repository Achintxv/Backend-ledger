const express = require("express")
const authController = require("../controllers/auth.controller")
const authMiddleware = require("../middleware/auth.middleware");
const router = express.Router()

/* POST /api/auth/register */
router.post("/register", authController.userRegisterController)

/** Post/api/auth/login */
router.post("/login", authController.userLoginController)

/** Post/api/auth/logout */
router.post("/logout", authMiddleware.authMiddleware, authController.userLogoutController)


module.exports = router