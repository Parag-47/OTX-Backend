import https from "node:https";
import axios from "axios";

// Persistent HTTPS keep-alive pool so 100+ concurrent OTP dispatches reuse TLS sockets cleanly
const whatsappHttpAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 100,
  timeout: 15000,
});

export const whatsappClient = axios.create({
  timeout: 10000,
  httpsAgent: whatsappHttpAgent,
});

function normalizeIndianWhatsAppPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

/**
 * Sends a transactional WhatsApp OTP notification using Meta Cloud API.
 * Supports Meta Authentication templates with COPY_CODE button (e.g. `otx_login`).
 *
 * @param {string} phone - User's 10-digit mobile phone number
 * @param {string} otp - The generated 6-digit verification code
 */
export async function sendWhatsAppOTP(phone, otp) {
  const internationalPhone = normalizeIndianWhatsAppPhone(phone);

  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const apiVersion = (process.env.WHATSAPP_API_VERSION || "v20.0").trim();
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const templateName = (process.env.WHATSAPP_TEMPLATE_NAME || "otx_login").trim();
  const templateLang = (process.env.WHATSAPP_TEMPLATE_LANG || "en").trim();
  const templateCategory = (process.env.WHATSAPP_TEMPLATE_CATEGORY || "AUTHENTICATION")
    .trim()
    .toUpperCase();

  if (!phoneNumberId || !accessToken) {
    throw new Error("WhatsApp gateway credentials are not configured.");
  }

  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  const components = [
    {
      type: "body",
      parameters: [
        {
          type: "text",
          text: String(otp),
        },
      ],
    },
  ];

  // Meta Authentication templates (like otx_login) with Copy Code button require button param index 0
  if (templateCategory === "AUTHENTICATION") {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [
        {
          type: "text",
          text: String(otp),
        },
      ],
    });
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: internationalPhone,
    type: "template",
    template: {
      name: templateName,
      language: { code: templateLang },
      components,
    },
  };

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await whatsappClient.post(url, payload, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      });

      console.log(`✅ WhatsApp OTP dispatched (${templateName}) to +${internationalPhone}:`, JSON.stringify(response.data));
      return { success: true, messageId: response.data?.messages?.[0]?.id || null };
    } catch (error) {
      const status = error.response?.status;
      const metaError = error.response?.data?.error;
      const isTransient =
        error.code === "ECONNRESET" ||
        error.code === "ETIMEDOUT" ||
        (status && status >= 500) ||
        metaError?.code === 131016 ||
        metaError?.code === 130429;

      if (isTransient && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
        continue;
      }

      if (error.code === "ECONNABORTED" || error.message.includes("timeout")) {
        console.error(`❌ Meta WhatsApp Gateway Timeout for +${internationalPhone}`);
        throw new Error("WhatsApp gateway is not responding. Please try again later.");
      }

      console.error(`❌ Meta WhatsApp Gateway Failure:`, metaError || error.message);

      if (metaError?.code === 131030) {
        throw new Error(`+${internationalPhone} is not whitelisted in your Meta Sandbox dashboard.`);
      }
      if (metaError?.code === 190) {
        throw new Error("Meta Access Token has expired or is invalid. Check system user permissions.");
      }
      if (metaError?.code === 132001) {
        throw new Error(`WhatsApp template '${templateName}' (${templateLang}) is not approved or not found.`);
      }
      if (metaError?.code === 130429 || metaError?.code === 80007) {
        throw new Error("WhatsApp OTP gateway is experiencing high traffic. Please retry in a few seconds.");
      }

      throw new Error(metaError?.message || "WhatsApp gateway dispatch failed.");
    }
  }
}