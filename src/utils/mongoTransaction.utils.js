import mongoose from "mongoose";

export function isTransientMongoError(error) {
  return Boolean(
    error?.code === 112 ||
      error?.errorLabelSet?.has?.("TransientTransactionError") ||
      error?.errorLabels?.includes?.("TransientTransactionError")
  );
}

export function isUnknownCommitResultError(error) {
  return Boolean(
    (error?.errorLabelSet?.has?.("UnknownTransactionCommitResult") ||
      error?.errorLabels?.includes?.("UnknownTransactionCommitResult")) &&
      error?.codeName !== "MaxTimeMSExpired"
  );
}

async function commitWithRetry(session, maxAttempts) {
  for (let commitAttempt = 1; commitAttempt <= maxAttempts; commitAttempt++) {
    try {
      await session.commitTransaction();
      return;
    } catch (error) {
      if (isUnknownCommitResultError(error) && commitAttempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 40 * commitAttempt));
        continue;
      }
      throw error;
    }
  }
}

/**
 * Executes a MongoDB multi-document transaction callback with MongoDB spec-compliant retries:
 * - UnknownTransactionCommitResult: retries commitTransaction() on the same session and preserves payload.
 * - TransientTransactionError / WriteConflict (112): aborts and replays work() in a new transaction.
 * Callback returns { commit: boolean, payload: any }.
 */
export async function withRetryableSession(work, maxAttempts = 4) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const result = await work(session);
      if (result?.commit === false) {
        await session.abortTransaction();
      } else {
        await commitWithRetry(session, maxAttempts);
      }
      return result?.payload;
    } catch (error) {
      try {
        if (session.inTransaction()) {
          await session.abortTransaction();
        }
      } catch (_abortErr) {
        // Ignore secondary abort failures so the original error propagates
      }
      if (isTransientMongoError(error) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 40 * attempt));
        continue;
      }
      throw error;
    } finally {
      session.endSession();
    }
  }
}
