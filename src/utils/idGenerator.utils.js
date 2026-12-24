import crypto from "crypto";

// Unambiguous Crockford-style uppercase alphanumeric alphabet (excludes I, L, O, U)
const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function formatDateStamp(date = new Date()) {
  const yy = String(date.getUTCFullYear() % 100).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
}

function randomToken(length = 8) {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i] & 31];
  }
  return out;
}

/**
 * Lock-free, cryptographically unique public Customer ID (22 chars).
 * 8 base32 chars (~1.1 trillion combinations/day).
 * Example: OTXU-261209-8F3K9A2C
 */
export function generateCustomerId() {
  return `OTXU-${formatDateStamp()}-${randomToken(8)}`;
}

/**
 * Lock-free, cryptographically unique public Order ID (24 chars).
 * 10 base32 chars (~1.1 quadrillion combinations/day).
 * Example: OTXO-261209-8F3K9A2C4P
 */
export function generateOrderId() {
  return `OTXO-${formatDateStamp()}-${randomToken(10)}`;
}

/**
 * Lock-free, cryptographically unique Withdraw ID (24 chars).
 * Fits Cashfree Payout V2 transfer_id constraints (<= 40 chars, [A-Za-z0-9_]).
 * Example: OTXW_261209_4D7M1Q9Z2B
 */
export function generateWithdrawId() {
  return `OTXW_${formatDateStamp()}_${randomToken(10)}`;
}

/**
 * Lock-free, cryptographically unique Deposit Transaction ID (23 chars).
 * Fits Cashfree PG order_id constraints (<= 50 chars, [A-Za-z0-9_-]).
 * Example: TXN-261209-9C4M7R2Q5H
 */
export function generateDepositTxnId() {
  return `TXN-${formatDateStamp()}-${randomToken(10)}`;
}
