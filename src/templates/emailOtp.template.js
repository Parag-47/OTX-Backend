import { escapeHtml, renderEmailLayout } from "./sharedStyle.js";

export default function EMAIL_OTP_TEMPLATE(otp) {
  const safeOtp = escapeHtml(String(otp || "").trim());

  const bodyHtml = `
    <p style="margin:0 0 18px 0;font-size:15px;color:#475569;line-height:1.6;">
      Your one-time verification code for <strong>OneTimeX</strong> is:
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
      <tr>
        <td align="center" style="background-color:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:20px 24px;">
          <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;color:#64748b;letter-spacing:1px;text-transform:uppercase;">Verification Code (Click to Select)</p>
          <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,Courier,monospace;font-size:34px;font-weight:800;letter-spacing:3px;color:#0f172a;line-height:1.2;-webkit-user-select:all;user-select:all;cursor:pointer;">${safeOtp}</div>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border-left:3px solid #2563eb;border-radius:0 8px 8px 0;">
      <tr>
        <td style="padding:12px 16px;">
          <p style="margin:0;font-size:13px;color:#475569;line-height:1.55;">
            &#9201; Valid for <strong>10 minutes</strong>.<br />
            &#128274; If you did not request this code, you can safely ignore this email.
          </p>
        </td>
      </tr>
    </table>
  `;

  return renderEmailLayout({
    title: "OTP Verification Code - OneTimeX",
    preheader: `Your OneTimeX verification code is ${safeOtp}. Valid for 10 minutes.`,
    badgeText: "Security Verification",
    badgeBg: "#eff6ff",
    badgeColor: "#1d4ed8",
    heading: "OTP Verification Code",
    bodyHtml,
  });
}
