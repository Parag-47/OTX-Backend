import crypto from "crypto";
import axios from "axios";
import ApiError from "../utils/ApiError.js";
import { User } from "../models/user.model.js";

const getBaseUrl = () => {
  return (process.env.CASHFREE_ENV || "").toLowerCase().trim() === "production"
    ? "https://api.cashfree.com/payout"
    : "https://sandbox.cashfree.com/payout";
};

const getTransferMode = (amountInPaise) => {
  return amountInPaise <= 50000000 ? "imps" : "neft";
};

const getPayoutHeaders = () => ({
  "x-client-id": process.env.CASHFREE_PAYOUT_CLIENT_ID,
  "x-client-secret": process.env.CASHFREE_PAYOUT_SECRET,
  "x-api-version": "2024-01-01",
  "Content-Type": "application/json",
});

export const triggerAutomatedPayout = async (
  amountInPaise,
  decryptedBankDetails,
  transferId,
  userId
) => {
  try {
    // Fetch and validate user contact details
    const user = await User.findById(userId).select("phone email");

    if (!user?.phone) {
      throw new ApiError(
        400,
        "Phone number missing. Please update profile before withdrawal."
      );
    }

    const amountInRupees = (amountInPaise / 100).toFixed(2);
    const cleanAccountNumber = String(decryptedBankDetails.accountNumber || "").trim();
    const cleanIfsc = String(decryptedBankDetails.ifscCode || "").toUpperCase().trim();
    // Scope beneficiary ID by bank fingerprint so updating bank details never routes funds to a stale 409 beneficiary
    const bankFingerprint = crypto
      .createHash("sha256")
      .update(`${userId}|${cleanAccountNumber}|${cleanIfsc}`)
      .digest("hex")
      .slice(0, 10);
    let beneId = `OTX_BENE_${userId}_${bankFingerprint}`;
    const headers = getPayoutHeaders();

    // 1. Create or reuse Beneficiary in Cashfree
    try {
      await axios.post(
        `${getBaseUrl()}/beneficiary`,
        {
          beneficiary_id: beneId,
          beneficiary_name: decryptedBankDetails.accountHolder,
          beneficiary_instrument_details: {
            bank_account_number: cleanAccountNumber,
            bank_ifsc: cleanIfsc,
          },
          beneficiary_contact_details: {
            beneficiary_email: user.email || "support@onetimex.in",
            beneficiary_phone: user.phone,
          },
        },
        { headers, timeout: 15000 }
      );
    } catch (beneError) {
      if (beneError?.response?.status !== 409) {
        const beneStatus = beneError?.response?.status || 500;
        throw new ApiError(
          beneStatus,
          `Beneficiary creation failed: ${beneError?.response?.data?.message || beneError.message}`
        );
      }

      const conflictCode = String(beneError?.response?.data?.code || "").toLowerCase();
      const conflictMsg = String(beneError?.response?.data?.message || "").toLowerCase();
      const isIdConflict =
        conflictCode === "beneficiary_id_already_exists" ||
        (!conflictCode && conflictMsg.includes("beneficiary_id"));

      if (!isIdConflict) {
        // Bank-detail conflict (e.g. beneficiary_already_exists): look up the existing beneficiary
        // by normalized bank_account_number + bank_ifsc and reuse its verified beneficiary_id.
        const lookupResponse = await axios.get(
          `${getBaseUrl()}/beneficiary?bank_account_number=${encodeURIComponent(
            cleanAccountNumber
          )}&bank_ifsc=${encodeURIComponent(cleanIfsc)}`,
          { headers, timeout: 15000 }
        );

        const existingBene = lookupResponse?.data;
        const existingBeneId = existingBene?.beneficiary_id;
        const existingStatus = String(existingBene?.beneficiary_status || "").toUpperCase();
        const returnedAcc = String(
          existingBene?.beneficiary_instrument_details?.bank_account_number || ""
        ).trim();
        const returnedIfsc = String(
          existingBene?.beneficiary_instrument_details?.bank_ifsc || ""
        )
          .toUpperCase()
          .trim();
        const hasMatchingInstrument =
          !existingBene?.beneficiary_instrument_details ||
          (returnedAcc === cleanAccountNumber && returnedIfsc === cleanIfsc);

        if (
          !existingBeneId ||
          !hasMatchingInstrument ||
          existingStatus === "DELETED" ||
          existingStatus === "INVALID"
        ) {
          throw new ApiError(
            409,
            "Conflicting beneficiary lookup failed verification for the requested bank account."
          );
        }

        beneId = existingBeneId;
      }
    }

    // 2. Trigger Transfer
    const transferPayload = {
      transfer_id: transferId,
      transfer_amount: parseFloat(amountInRupees),
      transfer_currency: "INR",
      transfer_mode: getTransferMode(amountInPaise),
      beneficiary_details: {
        beneficiary_id: beneId,
      },
    };

    if (process.env.CASHFREE_FUNDSOURCE_ID?.trim()) {
      transferPayload.fundsource_id = process.env.CASHFREE_FUNDSOURCE_ID.trim();
    }

    const response = await axios.post(`${getBaseUrl()}/transfers`, transferPayload, {
      headers,
      timeout: 15000,
    });

    const syncStatus = String(response.data?.status || "").toUpperCase();
    if (syncStatus === "FAILED" || syncStatus === "REJECTED") {
      throw new ApiError(
        400,
        response.data?.status_description ||
          response.data?.status_code ||
          `Transfer immediately ${syncStatus.toLowerCase()} by Cashfree`
      );
    }

    // V2 returns status like "RECEIVED" while bank settlement completes asynchronously
    return {
      accepted: true,
      cashfreeReferenceId: response.data?.cf_transfer_id || null,
      transferId,
      status: response.data?.status || "RECEIVED",
    };
  } catch (error) {
    console.error("Cashfree V2 Payout Error:", error?.response?.data || error.message);
    const statusCode = error?.statuscode || error?.response?.status || 500;
    throw new ApiError(
      statusCode,
      error?.response?.data?.message || error.message || "Failed to trigger automated payout"
    );
  }
};

/**
 * Queries Cashfree V2 Transfers API for authoritative real-time transfer status.
 */
export const fetchTransferStatus = async (transferId, { timeout = 10000, signal } = {}) => {
  if (!transferId) {
    throw new ApiError(400, "Transfer ID is required to fetch status");
  }

  try {
    const config = { headers: getPayoutHeaders(), timeout };
    if (signal) config.signal = signal;
    const response = await axios.get(
      `${getBaseUrl()}/transfers?transfer_id=${encodeURIComponent(transferId)}`,
      config
    );

    const data = response.data || {};
    return {
      transferId: data.transfer_id || transferId,
      cfTransferId: data.cf_transfer_id || null,
      status: String(data.status || "").toUpperCase(),
      statusCode: data.status_code || null,
      statusDescription: data.status_description || null,
      utr: data.transfer_utr || data.utr || null,
      raw: data,
    };
  } catch (error) {
    const statusCode = error?.response?.status || 500;
    throw new ApiError(
      statusCode,
      error?.response?.data?.message || error.message || "Failed to fetch Cashfree transfer status"
    );
  }
};