import crypto from "crypto";

const secretKey = process.env.AES_SECRET_KEY;

if (!secretKey || !/^[a-fA-F0-9]{64}$/.test(secretKey)) {
  throw new Error(
    "CRITICAL STARTUP FAILURE: AES_SECRET_KEY must be 64 hexadecimal characters (32 bytes)."
  );
}

const AES_SECRET_KEY = Buffer.from(secretKey, "hex");

const ALGORITHM = "aes-256-gcm";

/**
 * Encrypts a plain text string using AES-256-GCM
 * @param {string} text - The text to encrypt
 * @returns {string} - The encrypted string in format: iv:authTag:encryptedData
 */
export function encrypt(text) {
  if (!text) return text;

  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv(ALGORITHM, AES_SECRET_KEY, iv);

  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");

  const authTag = cipher.getAuthTag().toString("hex");

  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

/**
 * Decrypts a string that was encrypted with encrypt()
 * @param {string} hash - The encrypted string in format: iv:authTag:encryptedData
 * @returns {string} - The original plain text
 */
export function decrypt(hash) {
  if (!hash || !hash.includes(":")) return hash;

  try {
    const parts = hash.split(":");

    if (parts.length !== 3) {
      throw new Error("Invalid hash format");
    }

    const iv = Buffer.from(parts[0], "hex");
    const authTag = Buffer.from(parts[1], "hex");
    const encryptedText = parts[2];

    const decipher = crypto.createDecipheriv(ALGORITHM, AES_SECRET_KEY, iv, {
      authTagLength: 16,
    });

    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedText, "hex", "utf8");

    decrypted += decipher.final("utf8");

    return decrypted;
  } catch (error) {
    console.error("Decryption error:", error.message);
    throw new Error("Failed to decrypt data");
  }
}

/**
 * Creates a deterministic HMAC-SHA256 hash (Blind Index) for exact-match lookups & unique checks
 * @param {string} text - The raw value (e.g. PAN or Aadhaar)
 * @returns {string|null} - The hex HMAC hash
 */
export function hashDeterministic(text) {
  if (!text) return null;

  return crypto
    .createHmac("sha256", AES_SECRET_KEY)
    .update(String(text).toUpperCase().trim())
    .digest("hex");
}
