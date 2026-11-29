// Runs before any test file imports application code, so env validation passes.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.MONGO_URI = process.env.MONGO_URI ?? "mongodb://placeholder/unused";
process.env.MAX_ACCOUNTS_PER_USER = "50";
