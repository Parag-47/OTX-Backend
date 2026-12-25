import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import RedisStore from "rate-limit-redis";
import { valkey } from "../db/valkey.js";

const defaultHandler = (req, res, next, options) => {
  res.status(options.statusCode).json({ message: options.message });
};

const getSafeIp = (req) => {
  const rawIp = req.ip || req.socket?.remoteAddress || "127.0.0.1";
  return ipKeyGenerator(rawIp);
};

const isSessionBoundOtpRoute = (req) => {
  const path = String(req.path || "");
  return path.endsWith("/send-verification-otp") || path.endsWith("/send-email-otp");
};

const getAuthScopeKey = (req) => {
  const ip = getSafeIp(req);
  const sessionUserId = req.user?._id || req.session?.userId;

  // Authenticated/session-bound routes (checkAuthentication sets req.user) must key
  // by userId so request body fields cannot split or override the session's quota.
  if (req.user?._id || (sessionUserId && isSessionBoundOtpRoute(req))) {
    return `${ip}:${String(sessionUserId)}`;
  }

  const rawPhone = req.body?.phone ? String(req.body.phone).replace(/\D/g, "").slice(-10) : "";
  const rawEmail = req.body?.email ? String(req.body.email).trim().toLowerCase() : "";
  const target = rawPhone || rawEmail || (sessionUserId ? String(sessionUserId) : "") || "anon";
  return `${ip}:${target}`;
};

// Global limiter: 2500 requests per 15 minutes (supports 100+ users behind shared NAT/Wi-Fi)
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2500,
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many requests from this IP, please try again after 15 minutes",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:global:", // Unique prefix
  }),
});

// OTP limiter: 3 requests per 5 minutes scoped per IP+target so 100 concurrent users on shared Wi-Fi aren't blocked
export const otpLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many OTP requests for this account, please try again after 5 minutes",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  keyGenerator: getAuthScopeKey,
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:otp:", // Unique prefix
  }),
});

// Auth limiter: 5 FAILED attempts per 5 minutes scoped per IP+target (successful logins do not consume quota)
export const authLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many failed login attempts, please try again after 5 minutes",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  keyGenerator: getAuthScopeKey,
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:auth:", // Unique prefix
  }),
});

// Withdrawal limiter: 10 requests per 1 hour
export const withdrawalLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10, // Increased for easier testing and legitimate multiple attempts
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many withdrawal requests, please try again after 1 hour",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  keyGenerator: (req) => req.session?.userId || req.user?._id || `fallback-ip-${getSafeIp(req)}`,
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:withdrawal:", // Unique prefix
  }),
});

// PIN Change limiter: 3 requests per 1 hour
export const pinChangeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many PIN change attempts. Try again after 1 hour.",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  keyGenerator: (req) => req.session?.userId || req.user?._id || `fallback-ip-${getSafeIp(req)}`,
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:pinchange:", // Unique prefix
  }),
});

// KYC Verification limiter: 10 requests per 1 hour
export const kycVerifyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: defaultHandler,
  message: "Too many verification attempts. Try again in 1 hour.",
  skip: (req) => req.method === "OPTIONS", // Exclude CORS preflight requests
  keyGenerator: (req) => req.session?.userId || req.user?._id || `fallback-ip-${getSafeIp(req)}`,
  store: new RedisStore({
    sendCommand: (...args) => valkey.call(...args),
    prefix: "rl:kycverify:", // Unique prefix
  }),
});
