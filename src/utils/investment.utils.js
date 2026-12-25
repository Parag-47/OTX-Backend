export const MIN_INVESTMENT_RUPEES = 100000;
export const MIN_INVESTMENT_PAISE = MIN_INVESTMENT_RUPEES * 100; // ₹1,00,000 = 10,000,000 paise

/**
 * Calculates the minimum whole number of shares required so that
 * (shares * priceInPaise) >= MIN_INVESTMENT_PAISE (₹1,00,000).
 * Uses pure integer division + modulo to eliminate floating-point errors.
 *
 * @param {number} priceInPaise - Share price in integer paise (> 0)
 * @returns {number|null}
 */
export function calculateMinimumSharesFromPaise(priceInPaise) {
  if (typeof priceInPaise !== "number" || !Number.isFinite(priceInPaise)) {
    return null;
  }

  const normalizedPrice = Math.round(priceInPaise);
  if (normalizedPrice <= 0) {
    return null;
  }

  const quotient = Math.floor(MIN_INVESTMENT_PAISE / normalizedPrice);
  const remainder = MIN_INVESTMENT_PAISE % normalizedPrice;
  return remainder === 0 ? quotient : quotient + 1;
}

/**
 * Computes fee rate in basis points (bps) for a given base amount in paise.
 * 2.00% = 200 bps, 1.90% = 190 bps, ..., floor 1.65% = 165 bps.
 * Integer bps avoids IEEE-754 float drift like (1.70 - 2 * 0.01 = 1.6800000000000002).
 *
 * @param {number} baseAmountPaise
 * @returns {number} Fee in basis points (165..200)
 */
export function getFeeBps(baseAmountPaise) {
  if (!Number.isFinite(baseAmountPaise) || baseAmountPaise <= 0) {
    return 200;
  }

  const baseInRupees = baseAmountPaise / 100;
  if (baseInRupees <= 200000) return 200;
  if (baseInRupees <= 300000) return 190;
  if (baseInRupees <= 400000) return 180;
  if (baseInRupees <= 500000) return 170;

  const excessRupees = baseInRupees - 500000;
  const slabIndex = Math.ceil(excessRupees / 100000);
  return Math.max(170 - slabIndex, 165);
}

export function getFeePercentage(baseAmountPaise) {
  return getFeeBps(baseAmountPaise) / 100;
}

/**
 * Computes exact order pricing breakdown in integer paise.
 *
 * @param {number} quantity - Positive integer share count
 * @param {number} priceInPaise - Positive integer share price in paise
 */
export function calculateOrderPricing(quantity, priceInPaise) {
  const baseAmount = quantity * priceInPaise;
  const feeBps = getFeeBps(baseAmount);
  const feePercentage = feeBps / 100;
  const transactionFee = Math.round((baseAmount * feeBps) / 10000);
  const gst = Math.round((transactionFee * 18) / 100);
  const totalPayable = baseAmount + transactionFee + gst;

  return {
    baseAmount,
    feePercentage,
    transactionFee,
    gst,
    totalPayable,
  };
}
