import { WithdrawalRequest } from "../models/withdrawal.model.js";
import { Wallet } from "../models/wallet.model.js";
import { WalletTransaction } from "../models/walletTransaction.model.js";
import { fetchTransferStatus } from "./payout.service.js";
import { withRetryableSession } from "../utils/mongoTransaction.utils.js";

/**
 * Keeps an in-flight (Approved/Processing) withdrawal in transit ('Processing') while
 * recording any newly received UTR or Cashfree reference ID without finalizing it.
 * Safe against overwriting already-Completed or already-Rejected withdrawals.
 */
export async function markWithdrawalInTransit({
  withdrawalId,
  utr = null,
  cashfreeRefId = null,
}) {
  const updateFields = { status: "Processing" };
  if (utr) updateFields.utrNumber = utr;
  if (cashfreeRefId) updateFields.cashfreeReferenceId = cashfreeRefId;

  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: withdrawalId, status: { $in: ["Approved", "Processing"] } },
    { $set: updateFields },
    { new: true }
  );

  return {
    changed: false,
    status: updated?.status || "Processing",
    withdrawal: updated || null,
  };
}

/**
 * Atomically marks an Approved/Processing withdrawal as Completed and updates its ledger row to success.
 * Safe against concurrent webhooks and status-sync calls.
 */
export async function finalizeWithdrawalSuccess({
  withdrawalId,
  utr = null,
  cashfreeRefId = null,
}) {
  return withRetryableSession(async (session) => {
    const locked = await WithdrawalRequest.findOneAndUpdate(
      { _id: withdrawalId, status: { $in: ["Approved", "Processing"] } },
      {
        $set: {
          status: "Completed",
          submissionToken: null,
          submissionLeaseExpiresAt: null,
          ...(utr ? { utrNumber: utr } : {}),
          ...(cashfreeRefId ? { cashfreeReferenceId: cashfreeRefId } : {}),
        },
      },
      { new: true, session }
    );

    if (!locked) {
      // Check if it was already Completed without final bank UTR or Cashfree ref ID
      // (e.g. TRANSFER_SUCCESS followed by TRANSFER_ACKNOWLEDGED)
      const existing = await WithdrawalRequest.findById(withdrawalId).session(session);
      const needsUtrUpdate = Boolean(utr) && existing?.utrNumber !== utr;
      const needsRefUpdate =
        Boolean(cashfreeRefId) && existing?.cashfreeReferenceId !== cashfreeRefId;
      if (existing?.status === "Completed" && (needsUtrUpdate || needsRefUpdate)) {
        if (needsUtrUpdate) existing.utrNumber = utr;
        if (needsRefUpdate) existing.cashfreeReferenceId = cashfreeRefId;
        await existing.save({ session });
        return {
          commit: true,
          payload: { changed: true, status: "Completed", withdrawal: existing },
        };
      }

      return {
        commit: false,
        payload: {
          changed: false,
          alreadyFinalized: true,
          status: existing?.status || "Unknown",
        },
      };
    }

    await WalletTransaction.findOneAndUpdate(
      { transactionId: locked.withdrawId },
      { $set: { status: "success" } },
      { session }
    );

    return {
      commit: true,
      payload: { changed: true, status: "Completed", withdrawal: locked },
    };
  });
}

async function applyRejectionAndRefund({
  withdrawalId,
  allowedStatuses,
  reason = "Transfer rejected by gateway/bank",
  excludeManual = false,
  submissionToken = null,
}) {
  return withRetryableSession(async (session) => {
    const lockQuery = {
      _id: withdrawalId,
      status: { $in: allowedStatuses },
      ...(excludeManual ? { payoutMethod: { $ne: "manual" } } : {}),
      ...(submissionToken ? { submissionToken } : {}),
    };

    const locked = await WithdrawalRequest.findOneAndUpdate(
      lockQuery,
      {
        $set: {
          status: "Rejected",
          rejectionReason: reason,
          submissionToken: null,
          submissionLeaseExpiresAt: null,
        },
      },
      { new: true, session }
    );

    if (!locked) {
      const existing = await WithdrawalRequest.findById(withdrawalId).session(session);
      return {
        commit: false,
        payload: {
          changed: false,
          alreadyFinalized: true,
          status: existing?.status || "Unknown",
        },
      };
    }

    await Wallet.findOneAndUpdate(
      { userId: locked.userId },
      { $inc: { balance: locked.amount } },
      { session }
    );

    await WalletTransaction.create(
      [
        {
          userId: locked.userId,
          transactionId: `${locked.withdrawId}-REV-REFUND`,
          type: "refund",
          totalAmount: locked.amount,
          depositAmount: locked.amount,
          gatewayFee: 0,
          gst: 0,
          status: "success",
          description: `Auto-refund: ${reason} (${locked.withdrawId})`,
        },
      ],
      { session }
    );

    await WalletTransaction.findOneAndUpdate(
      { transactionId: locked.withdrawId },
      { $set: { status: "failed" } },
      { session }
    );

    return {
      commit: true,
      payload: { changed: true, status: "Rejected", withdrawal: locked },
    };
  });
}

/**
 * Atomically marks an Approved/Processing withdrawal as Rejected, updates ledger to failed,
 * and credits the full deducted amount back into the user's wallet.
 * Never reverses an already-Completed withdrawal on stale FAILED/REJECTED notifications.
 */
export async function finalizeWithdrawalFailure({
  withdrawalId,
  reason = "Transfer rejected by gateway/bank",
  submissionToken = null,
}) {
  return applyRejectionAndRefund({
    withdrawalId,
    allowedStatuses: ["Approved", "Processing"],
    reason,
    submissionToken,
  });
}

/**
 * Idempotently handles a confirmed bank/gateway reversal (REVERSED / TRANSFER_REVERSED).
 * Can transition Approved, Processing, OR an already-Completed automated withdrawal to Rejected
 * and refund the user's wallet once (never touching manual payouts or already-Rejected records).
 */
export async function finalizeWithdrawalReversal({
  withdrawalId,
  reason = "Transfer reversed by bank/gateway",
}) {
  return applyRejectionAndRefund({
    withdrawalId,
    allowedStatuses: ["Approved", "Processing", "Completed"],
    reason,
    excludeManual: true,
  });
}

/**
 * Queries Cashfree directly for an automated withdrawal (including Completed ones when checking
 * for post-completion reversals) and applies the final ACID state transition if settled/reversed.
 */
export async function reconcileWithdrawalWithCashfree(withdrawalDoc, requestOptions = {}) {
  const isManualCompleted =
    withdrawalDoc?.status === "Completed" && withdrawalDoc?.payoutMethod === "manual";
  if (
    !withdrawalDoc ||
    isManualCompleted ||
    !["Approved", "Processing", "Completed"].includes(withdrawalDoc.status)
  ) {
    return {
      changed: false,
      status: withdrawalDoc?.status || "Unknown",
      message: "Withdrawal is not in an active reconciliation state.",
    };
  }

  const cfState = await fetchTransferStatus(withdrawalDoc.withdrawId, requestOptions);

  // Only finalize Completed when Cashfree confirms BOTH status === SUCCESS and statusCode === COMPLETED.
  if (cfState.status === "SUCCESS" && cfState.statusCode === "COMPLETED") {
    const result = await finalizeWithdrawalSuccess({
      withdrawalId: withdrawalDoc._id,
      utr: cfState.utr,
      cashfreeRefId: cfState.cfTransferId || withdrawalDoc.cashfreeReferenceId,
    });
    return { ...result, cashfree: cfState };
  }

  if (cfState.status === "SUCCESS" || cfState.statusCode === "SENT_TO_BENEFICIARY") {
    if (withdrawalDoc.status === "Completed") {
      return {
        changed: false,
        alreadyFinalized: true,
        status: "Completed",
        cashfree: cfState,
        message: "Withdrawal already completed.",
      };
    }

    await markWithdrawalInTransit({
      withdrawalId: withdrawalDoc._id,
      utr: cfState.utr,
      cashfreeRefId: cfState.cfTransferId || withdrawalDoc.cashfreeReferenceId,
    });
    return {
      changed: false,
      status: "Processing",
      cashfree: cfState,
      message: `Cashfree transfer is in transit (${cfState.statusCode || cfState.status}).`,
    };
  }

  if (cfState.status === "REVERSED" || ["REJECTED", "FAILED"].includes(cfState.status)) {
    const reasonParts = [cfState.statusCode, cfState.statusDescription].filter(Boolean);
    const reason =
      reasonParts.length > 0
        ? reasonParts.join(": ")
        : `Cashfree transfer ${cfState.status.toLowerCase()}`;

    // Distinguish REVERSED from ordinary FAILED/REJECTED: only REVERSED can reverse & refund Completed.
    const result =
      cfState.status === "REVERSED"
        ? await finalizeWithdrawalReversal({ withdrawalId: withdrawalDoc._id, reason })
        : await finalizeWithdrawalFailure({ withdrawalId: withdrawalDoc._id, reason });
    return { ...result, cashfree: cfState };
  }

  return {
    changed: false,
    status: withdrawalDoc.status,
    cashfree: cfState,
    message: `Cashfree status is still ${cfState.status || "PENDING"}.`,
  };
}

const COMPLETED_REVERSAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const COMPLETED_REVERSAL_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Non-blocking best-effort sync for in-flight automated payouts and recently Completed
 * automated payouts (for missed bank reversals), tracked via automatedPayoutAttempted
 * or legacy cashfreeReferenceId while excluding manual payouts.
 * Keeps Dashboard and Recent Transactions truthful even when Cashfree times out or a webhook is missed.
 */
export async function reconcileInFlightPayouts(filterQuery = {}, { maxDurationMs = 0 } = {}) {
  const controller = maxDurationMs > 0 ? new AbortController() : null;
  const deadline = maxDurationMs > 0 ? Date.now() + maxDurationMs : Infinity;

  const runReconcile = async () => {
    try {
      const now = Date.now();
      const twoSecondsAgo = new Date(now - 2000);
      const completedWindowStart = new Date(now - COMPLETED_REVERSAL_WINDOW_MS);
      const completedRepollCutoff = new Date(now - COMPLETED_REVERSAL_POLL_INTERVAL_MS);

      const staleCandidates = await WithdrawalRequest.find({
        ...filterQuery,
        payoutMethod: { $ne: "manual" },
        $and: [
          {
            $or: [
              { automatedPayoutAttempted: true },
              { cashfreeReferenceId: { $type: "string", $ne: "" } },
            ],
          },
          {
            $or: [
              {
                status: { $in: ["Approved", "Processing"] },
                updatedAt: { $lte: twoSecondsAgo },
              },
              {
                status: "Completed",
                updatedAt: { $gte: completedWindowStart, $lte: twoSecondsAgo },
                $or: [
                  { lastPolledAt: null },
                  { lastPolledAt: { $exists: false } },
                  { lastPolledAt: { $lte: completedRepollCutoff } },
                ],
              },
            ],
          },
        ],
      })
        .sort({ lastPolledAt: 1, createdAt: -1 })
        .limit(5);

      if (staleCandidates.length === 0) return;
      if (controller?.signal?.aborted || Date.now() >= deadline) return;

      const remainingMs = Number.isFinite(deadline) ? deadline - Date.now() : 10000;
      if (remainingMs <= 0) return;
      const requestOptions = {
        timeout: Math.max(100, Math.min(10000, remainingMs)),
        ...(controller ? { signal: controller.signal } : {}),
      };

      const polledAt = new Date();
      await Promise.allSettled(
        staleCandidates.map((w) => reconcileWithdrawalWithCashfree(w, requestOptions))
      );

      if (controller?.signal?.aborted) return;

      try {
        await WithdrawalRequest.updateMany(
          { _id: { $in: staleCandidates.map((w) => w._id) } },
          { $set: { lastPolledAt: polledAt } },
          { timestamps: false }
        );
      } catch (pollMarkErr) {
        console.warn("Failed updating withdrawal lastPolledAt:", pollMarkErr.message);
      }
    } catch (err) {
      console.warn("Background payout reconciliation warning:", err.message);
    }
  };

  if (!(maxDurationMs > 0)) {
    return runReconcile();
  }

  let timerId;
  try {
    return await Promise.race([
      runReconcile(),
      new Promise((resolve) => {
        timerId = setTimeout(() => {
          controller.abort();
          resolve();
        }, maxDurationMs);
      }),
    ]);
  } finally {
    clearTimeout(timerId);
  }
}
