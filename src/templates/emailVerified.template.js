import { escapeHtml, OTX_FRONTEND_URL, renderEmailLayout } from "./sharedStyle.js";

export default function EMAIL_VERIFIED_TEMPLATE(userName = "User") {
  const safeUserName = escapeHtml(userName || "Investor");
  const dashboardUrl = `${OTX_FRONTEND_URL}/dashboard`;

  const bodyHtml = `
    <p style="margin:0 0 20px 0;font-size:15px;color:#475569;line-height:1.6;">
      Hello <strong>${safeUserName}</strong>,<br />
      Your email address has been verified successfully. Your <strong>OneTimeX</strong> account is now secured for trade confirmations, KYC notifications, and wallet alerts.
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:0 0 24px 0;">
      <tr>
        <td style="padding:16px 20px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:#334155;line-height:1.5;">
            <strong>&#128274; Account Security:</strong> Verified email notifications and account protection active.
          </p>
          <p style="margin:0 0 8px 0;font-size:13px;color:#334155;line-height:1.5;">
            <strong>&#128200; Order &amp; KYC Alerts:</strong> Receive instant share allotment and payout status updates.
          </p>
          <p style="margin:0;font-size:13px;color:#334155;line-height:1.5;">
            <strong>&#128737;&#65039; Safety Tip:</strong> Keep your OTX PIN confidential at all times.
          </p>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
      <tr>
        <td align="center">
          <a href="${dashboardUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:13px 28px;border-radius:10px;">
            Go to Dashboard &rarr;
          </a>
        </td>
      </tr>
    </table>
  `;

  return renderEmailLayout({
    title: "Email Verified - OneTimeX",
    preheader: "Your OneTimeX email address is verified and secured.",
    badgeText: "Account Verified",
    badgeBg: "#ecfdf5",
    badgeColor: "#047857",
    heading: "Email Verified Successfully",
    bodyHtml,
  });
}
