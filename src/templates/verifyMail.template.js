import { escapeHtml, renderEmailLayout } from "./sharedStyle.js";

export default function EMAIL_VERIFICATION_TEMPLATE(link) {
  const safeLink = escapeHtml(link);

  const bodyHtml = `
    <p style="margin:0 0 22px 0;font-size:15px;color:#475569;line-height:1.6;">
      Welcome to <strong>OneTimeX</strong>. Please confirm your email address by clicking the secure verification button below:
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
      <tr>
        <td align="center">
          <a href="${safeLink}" style="display:inline-block;background-color:#2563eb;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:13px 30px;border-radius:10px;">
            Verify Email Address
          </a>
        </td>
      </tr>
    </table>

    <p style="margin:0;font-size:13px;color:#64748b;line-height:1.55;">
      If you did not create an account on <strong>OneTimeX</strong>, you can safely ignore this message.
    </p>
  `;

  return renderEmailLayout({
    title: "Verify Your Email Address - OneTimeX",
    preheader: "Confirm your email address to activate your OneTimeX account.",
    badgeText: "Email Verification",
    badgeBg: "#eff6ff",
    badgeColor: "#1d4ed8",
    heading: "Verify Your Email Address",
    bodyHtml,
  });
}
