import { escapeHtml, renderEmailLayout } from "./sharedStyle.js";

export default function PASSWORD_RESET_TEMPLATE(link) {
  const safeLink = escapeHtml(link);

  const bodyHtml = `
    <p style="margin:0 0 22px 0;font-size:15px;color:#475569;line-height:1.6;">
      We received a request to reset the password for your <strong>OneTimeX</strong> account. Click the button below to set a new password:
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
      <tr>
        <td align="center">
          <a href="${safeLink}" style="display:inline-block;background-color:#2563eb;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:13px 30px;border-radius:10px;">
            Reset Password
          </a>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#fef2f2;border-left:3px solid #dc2626;border-radius:0 8px 8px 0;">
      <tr>
        <td style="padding:12px 16px;">
          <p style="margin:0;font-size:13px;color:#7f1d1d;line-height:1.55;">
            This link expires in <strong>15 minutes</strong>. If you did not request a password reset, ignore this email — your account remains secure.
          </p>
        </td>
      </tr>
    </table>
  `;

  return renderEmailLayout({
    title: "Reset Your Password - OneTimeX",
    preheader: "Reset your OneTimeX account password (expires in 15 minutes).",
    badgeText: "Password Reset",
    badgeBg: "#fef2f2",
    badgeColor: "#b91c1c",
    heading: "Reset Your Password",
    bodyHtml,
  });
}
