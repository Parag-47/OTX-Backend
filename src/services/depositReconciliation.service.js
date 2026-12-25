import cron from "node-cron";
import { Wallet } from "../models/wallet.model.js";
import { WalletTransaction } from "../models/walletTransaction.model.js";
import { fetchCashfreeOrderPayments } from "./cashfree.service.js";
import { withRetryableSession } from "../utils/mongoTransaction.utils.js";

const DEFAULT_EXPIRY_GRACE_MS = 60 * 1000;
const FALLBACK_15M_CUTOFF_MS = 17 * 60 * 1000;
const STALE_6H_CUTOFF_MS = 6 * 60 * 60 * 1000;
const RECONCILE_RETRY_BACKOFF_MS = 10 * 60 * 1000;
const IN_FLIGHT_RETRY_BACKOFF_MS = 2 * 60 * 1000;

const TERMINAL_NON_SUCCESS_PAYMENT_STATUSES = new Set([
  "FAILED",
  "USER_DROPPED",
  "CANCELLED",
  "VOID",
]);

/**
 * Returns an in-flight (non-terminal, non-SUCCESS) Cashfree payment attempt if present.
 * Note: Under Cashfree PG 2023-08-01, NOT_ATTEMPTED is an initial non-terminal state
 * (transaction created, awaiting bank acknowledgement) and can still settle within its TTL
 * after order_expiry_time, so it is intentionally treated as in flight.
 */
export function findInFlightPayment(payments = []) {
  return (
    payments.find((p) => {
      const s = String(p?.payment_status || "").toUpperCase();
      return Boolean(s) && s !== "SUCCESS" && !TERMINAL_NON_SUCCESS_PAYMENT_STATUSES.has(s);
    }) || null
  );
}

/**
 * Atomically transitions a deposit transaction to 'success' and credits the user's wallet once.
 * Enforces exact amount match and handles concurrent webhook / verify-payment / cron calls safely.
 */
export async function creditDepositTransactionAtomically({
  orderId,
  userId = null,
  paidPayment,
  allowExpiredRecovery = true,
  allowFailedRetry = false,
}) {
  if (!orderId || !paidPayment) {
    return { changed: false, status: "failed", message: "Invalid payment verification payload" };
  }

  const paidAmountInPaise = Math.round(Number(paidPayment.payment_amount) * 100);
  if (!Number.isFinite(paidAmountInPaise) || paidAmountInPaise <= 0) {
    return { changed: false, mismatch: true, status: "failed" };
  }

  const allowedStatuses = ["pending"];
  if (allowExpiredRecovery) allowedStatuses.push("expired");
  if (allowFailedRetry) allowedStatuses.push("failed");

  return withRetryableSession(async (session) => {
    const filter = { transactionId: orderId, type: "deposit" };
    if (userId) filter.userId = userId;

    const existing = await WalletTransaction.findOne(filter).session(session);
    if (!existing) {
      return { commit: false, payload: { notFound: true, changed: false } };
    }

    if (existing.status === "success") {
      const wallet = await Wallet.findOne({ userId: existing.userId }).session(session);
      return {
        commit: false,
        payload: { changed: false, alreadyCredited: true, status: "success", balance: wallet?.balance || 0 },
      };
    }

    if (!allowedStatuses.includes(existing.status)) {
      return {
        commit: false,
        payload: { changed: false, status: existing.status, expired: existing.status === "expired" },
      };
    }

    if (paidAmountInPaise !== existing.totalAmount) {
      await WalletTransaction.findOneAndUpdate(
        { _id: existing._id, status: existing.status },
        {
          $set: {
            status: "failed",
            paymentDetails: {
              ...paidPayment,
              error: `Amount mismatch: got ₹${paidPayment.payment_amount}, expected ₹${existing.totalAmount / 100}`,
            },
          },
        },
        { session }
      );
      return {
        commit: true,
        payload: {
          changed: true,
          mismatch: true,
          status: "failed",
          expectedAmount: existing.totalAmount,
          paidAmount: paidAmountInPaise,
        },
      };
    }

    const updated = await WalletTransaction.findOneAndUpdate(
      { _id: existing._id, status: { $in: allowedStatuses } },
      {
        $set: {
          status: "success",
          paymentDetails: paidPayment,
          reconcileRetryAfter: null,
          ...(existing.status === "expired" || existing.status === "failed"
            ? { description: "Late Cashfree settlement verified & credited safely" }
            : {}),
        },
      },
      { new: true, session }
    );

    if (!updated) {
      const wallet = await Wallet.findOne({ userId: existing.userId }).session(session);
      return {
        commit: false,
        payload: { changed: false, alreadyCredited: true, status: "success", balance: wallet?.balance || 0 },
      };
    }

    const wallet = await Wallet.findOneAndUpdate(
      { userId: updated.userId },
      { $inc: { balance: updated.depositAmount } },
      { new: true, upsert: true, session }
    );

    return {
      commit: true,
      payload: {
        changed: true,
        status: "success",
        creditedAmount: updated.depositAmount,
        balance: wallet.balance,
      },
    };
  });
}

/**
 * Records a short retry deferral on a pending deposit so repeated transient errors
 * do not pin subsequent sweeps, while keeping the deposit eligible for future attempts.
 */
async function deferDepositRetry(txn, backoffMs = RECONCILE_RETRY_BACKOFF_MS) {
  if (!txn?._id) return;
  try {
    await WalletTransaction.findOneAndUpdate(
      { _id: txn._id, type: "deposit", status: "pending" },
      { $set: { reconcileRetryAfter: new Date(Date.now() + backoffMs) } }
    );
  } catch (deferErr) {
    console.warn(
      `[DepositReconcile] Failed to defer retry for ${txn?.transactionId || txn._id}:`,
      deferErr.message
    );
  }
}

/**
 * Verifies one overdue pending deposit with Cashfree before expiring it.
 * If Cashfree confirms PAID, credits wallet; otherwise marks expired after cutoff.
 */
export async function reconcileSingleDeposit(
  txn,
  fallbackExpiryMs = FALLBACK_15M_CUTOFF_MS,
  requestOptions = {}
) {
  if (!txn || txn.type !== "deposit" || txn.status !== "pending") {
    return { changed: false, status: txn?.status || "unknown" };
  }

  let payments = [];
  let orderMissingOnGateway = false;

  try {
    payments = await fetchCashfreeOrderPayments(txn.transactionId, requestOptions);
  } catch (err) {
    if (requestOptions?.signal?.aborted || err?.code === "ERR_CANCELED" || err?.name === "AbortError") {
      return { changed: false, status: "pending", aborted: true };
    }
    if (err?.response?.status === 404) {
      orderMissingOnGateway = true;
    } else {
      console.warn(`[DepositReconcile] Cashfree check skipped for ${txn.transactionId}:`, err.message);
      await deferDepositRetry(txn);
      return { changed: false, status: "pending" };
    }
  }

  const paid = payments.find((p) => String(p?.payment_status || "").toUpperCase() === "SUCCESS");
  if (paid) {
    return creditDepositTransactionAtomically({
      orderId: txn.transactionId,
      paidPayment: paid,
      allowExpiredRecovery: true,
      allowFailedRetry: true,
    });
  }

  const effectiveExpiryMs = txn.expiresAt
    ? new Date(txn.expiresAt).getTime() + DEFAULT_EXPIRY_GRACE_MS
    : new Date(txn.createdAt).getTime() + fallbackExpiryMs;

  if (!orderMissingOnGateway && Date.now() < effectiveExpiryMs) {
    return { changed: false, status: "pending" };
  }

  // If Cashfree reports an in-flight payment (e.g. PENDING/FLAGGED), checkout has expired
  // (Cashfree blocks new attempts via order_expiry_time) but settlement is still pending.
  // Keep WalletTransaction.status = "pending" so later polling can still finalize it.
  const inFlightPayment = !orderMissingOnGateway ? findInFlightPayment(payments) : null;
  if (inFlightPayment) {
    await WalletTransaction.findOneAndUpdate(
      { _id: txn._id, type: "deposit", status: "pending" },
      {
        $set: {
          description: "Checkout expired; awaiting final bank settlement for in-flight payment",
          paymentDetails: inFlightPayment,
          reconcileRetryAfter: new Date(Date.now() + IN_FLIGHT_RETRY_BACKOFF_MS),
        },
      }
    );
    return { changed: false, status: "pending", inFlight: true };
  }

  const hasDroppedPayment = payments.some((p) =>
    ["USER_DROPPED", "FAILED", "CANCELLED"].includes(String(p?.payment_status || "").toUpperCase())
  );

  const updated = await WalletTransaction.findOneAndUpdate(
    { _id: txn._id, type: "deposit", status: "pending" },
    {
      $set: {
        status: "expired",
        reconcileRetryAfter: null,
        description: orderMissingOnGateway
          ? "Deposit session expired (no active gateway order)"
          : hasDroppedPayment
          ? "Deposit session expired after payment drop/failure"
          : "Deposit session expired (15-min payment window elapsed)",
      },
    },
    { new: true }
  );

  return { changed: Boolean(updated), status: updated?.status || txn.status };
}

/**
 * Reconciles overdue pending deposits for a single user (on view) or platform-wide (cron).
 * Strictly filters type: "deposit" so pending withdrawals are never touched.
 */
export async function sweepPendingDeposits({
  userId = null,
  olderThanMs = FALLBACK_15M_CUTOFF_MS,
  limit = 25,
  maxDurationMs = 0,
  requireAgeCutoff = false,
} = {}) {
  const deadline = maxDurationMs > 0 ? Date.now() + maxDurationMs : Infinity;
  const controller = maxDurationMs > 0 ? new AbortController() : null;

  const runSweep = async () => {
    try {
      const now = Date.now();
      const expiryGraceCutoff = new Date(now - DEFAULT_EXPIRY_GRACE_MS);
      const createdCutoff = new Date(now - olderThanMs);
      const enforceCreatedCutoff = requireAgeCutoff || olderThanMs > FALLBACK_15M_CUTOFF_MS;

      const expiredWithDeadlineFilter = enforceCreatedCutoff
        ? { expiresAt: { $lte: expiryGraceCutoff }, createdAt: { $lte: createdCutoff } }
        : { expiresAt: { $lte: expiryGraceCutoff } };

      const query = {
        type: "deposit",
        status: "pending",
        reconcileRetryAfter: { $not: { $gt: new Date(now) } },
        $or: [
          expiredWithDeadlineFilter,
          { expiresAt: { $exists: false }, createdAt: { $lte: createdCutoff } },
          { expiresAt: null, createdAt: { $lte: createdCutoff } },
        ],
      };
      if (userId) query.userId = userId;

      const candidates = await WalletTransaction.find(query)
        .sort({ reconcileRetryAfter: 1, createdAt: 1 })
        .limit(limit);
      let reconciledCount = 0;

      for (const txn of candidates) {
        if (controller?.signal?.aborted || Date.now() >= deadline) break;
        const remainingMs = Number.isFinite(deadline) ? deadline - Date.now() : 10000;
        if (remainingMs <= 0) break;
        const requestOptions = {
          timeout: Math.max(100, Math.min(10000, remainingMs)),
          ...(controller ? { signal: controller.signal } : {}),
        };
        try {
          const res = await reconcileSingleDeposit(txn, olderThanMs, requestOptions);
          if (res?.aborted) break;
          if (res?.changed) reconciledCount += 1;
        } catch (itemErr) {
          if (controller?.signal?.aborted || itemErr?.code === "ERR_CANCELED") break;
          console.warn(
            `[DepositReconcile] Error reconciling deposit ${txn?.transactionId || txn?._id}:`,
            itemErr.message
          );
          await deferDepositRetry(txn);
        }
      }

      return reconciledCount;
    } catch (err) {
      console.warn("Pending deposit sweep warning:", err.message);
      return 0;
    }
  };

  if (!(maxDurationMs > 0)) {
    return runSweep();
  }

  let timerId;
  try {
    return await Promise.race([
      runSweep(),
      new Promise((resolve) => {
        timerId = setTimeout(() => {
          controller.abort();
          resolve(0);
        }, maxDurationMs);
      }),
    ]);
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Starts the node-cron background jobs for expiring stale pending deposits:
 * 1) Boot cleanup (10s after start): sweeps 6h+ stale deposits.
 * 2) Every 5 minutes: expires overdue 15-minute checkout sessions after Cashfree check.
 * 3) Every hour: deep cleanup sweep for any 6h+ unclosed pending deposits.
 */
export function startDepositExpiryCron() {
  let isRunning = false;

  const runSafeSweep = async (olderThanMs, limit, label, requireAgeCutoff = false) => {
    if (isRunning) return;
    isRunning = true;
    try {
      const count = await sweepPendingDeposits({ olderThanMs, limit, requireAgeCutoff });
      if (count > 0) {
        console.log(`[DepositCron:${label}] Reconciled ${count} overdue pending deposit(s).`);
      }
    } catch (err) {
      console.error(`[DepositCron:${label}] Sweep error:`, err.message);
    } finally {
      isRunning = false;
    }
  };

  setTimeout(() => runSafeSweep(STALE_6H_CUTOFF_MS, 100, "BOOT_6H_CLEANUP", true), 10000).unref();
  cron.schedule("*/5 * * * *", () => runSafeSweep(FALLBACK_15M_CUTOFF_MS, 25, "15M_SWEEP", false));
  cron.schedule("0 * * * *", () => runSafeSweep(STALE_6H_CUTOFF_MS, 100, "6H_SWEEP", true));
}
