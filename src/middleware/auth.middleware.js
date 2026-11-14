const userModel = require("../models/user.model")
const jwt = require("jsonwebtoken")
const tokenBlacklistModel = require("../models/blacklist.model")

function getToken(req) {

    const cookieToken = req.cookies?.token;

    if (cookieToken) {
        return cookieToken;
    }

    const authorization = req.headers.authorization;

    if (
        authorization &&
        authorization.startsWith("Bearer ")
    ) {
        return authorization.slice(7);
    }

    return null;
}

async function authenticate(req, res, next, requireSystemUser = false) {
    try {
        const token = getToken(req);
        if (!token) {
            return res.status(401).json({
                message: "Unauthorized access, token is missing"
            });
        }

        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not configured");
        }

        const isBlacklisted = await tokenBlacklistModel.findOne({
            token
        });

        if (isBlacklisted) {
            return res.status(401).json({
                message: "Unauthorized access, token is invalid"
            });
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        let userQuery = userModel.findById(decoded.userId);

        if (requireSystemUser) {
            userQuery = userQuery.select("+systemUser");
        }

        const user = await userQuery;

        if (!user) {
            return res.status(401).json({
                message: "User no longer exists"
            });
        }

        if (requireSystemUser && user.systemUser !== true) {

            return res.status(403).json({
                message: "Forbidden access, system user only"
            });
        }

        req.user = user;

        return next();
    } catch (error) {
        console.error("Authentication error:", error);

        return res.status(401).json({
            message: "Unauthorized access, token is invalid"
        });
    }
}

async function authMiddleware(req, res, next){
    return authenticate(
        req,
        res,
        next,
        false
    );
}

async function authSystemUserMiddleware(req, res, next){
    return authenticate(
        req,
        res,
        next,
        true
    );
}

module.exports = {
    authMiddleware,
    authSystemUserMiddleware
}