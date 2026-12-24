import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const frontendOrigin = (process.env.PROD_FRONTEND_ORIGIN || "https://onetimex.in").replace(/\/+$/, "");

const primaryLogoPath = path.resolve(__dirname, "../../public/otx-email-logo.png");
const fallbackLogoPath = path.resolve(__dirname, "../../../OneTimeX/public/otx-email-logo.png");

export const RESOLVED_EMAIL_LOGO_PATH = fs.existsSync(primaryLogoPath)
  ? primaryLogoPath
  : fs.existsSync(fallbackLogoPath)
    ? fallbackLogoPath
    : null;

// Prefer inline CID attachment when the crisp local 160x160 icon exists so Gmail never shows broken external proxy icons
export const USE_HOSTED_LOGO = !RESOLVED_EMAIL_LOGO_PATH;
export const OTX_LOGO_URL = RESOLVED_EMAIL_LOGO_PATH
  ? "cid:otx_logo"
  : process.env.OTX_LOGO_URL || "https://www.onetimex.in/newlogootx.png";

export const OTX_FRONTEND_URL = frontendOrigin;

export function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders a table-based, 100% inline-styled fintech email shell compatible with Gmail Web, Mobile & Outlook.
 */
export function renderEmailLayout({
  title = "OneTimeX Notification",
  preheader = "",
  badgeText = "SECURITY NOTICE",
  badgeBg = "#eff6ff",
  badgeColor = "#1d4ed8",
  heading = "",
  bodyHtml = "",
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  ${
    preheader
      ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>`
      : ""
  }
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 6px 24px rgba(15,23,42,0.06);">
          <!-- Top Brand Banner -->
          <tr>
            <td style="background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 65%,#2563eb 100%);background-color:#0f172a;padding:24px 32px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:12px;">
                          <img src="${OTX_LOGO_URL}" alt="OneTimeX" width="38" height="38" style="display:block;width:38px;height:38px;border-radius:10px;border:1px solid rgba(255,255,255,0.22);background-color:#1e3a8a;" />
                        </td>
                        <td valign="middle">
                          <div style="font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;line-height:1.15;">OneTimeX</div>
                          <div style="font-size:10px;font-weight:600;color:#93c5fd;letter-spacing:0.5px;text-transform:uppercase;margin-top:3px;">Unlisted Shares | Listed Stocks | Insurance</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:rgba(255,255,255,0.14);color:#e0f2fe;font-size:10px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;">Official Mail</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Card Content -->
          <tr>
            <td style="padding:32px 32px 24px 32px;">
              <div style="margin-bottom:14px;">
                <span style="display:inline-block;background-color:${badgeBg};color:${badgeColor};font-size:11px;font-weight:700;letter-spacing:0.8px;padding:5px 12px;border-radius:999px;text-transform:uppercase;">
                  ${escapeHtml(badgeText)}
                </span>
              </div>
              <h1 style="margin:0 0 12px 0;font-size:22px;font-weight:800;color:#0f172a;line-height:1.3;letter-spacing:-0.3px;">
                ${escapeHtml(heading)}
              </h1>
              ${bodyHtml}
            </td>
          </tr>

          <!-- Security Footer -->
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 32px;">
              <p style="margin:0 0 8px 0;font-size:12px;color:#64748b;line-height:1.5;">
                This is an automated security communication from <strong>OneTimeX</strong>. Never share your OTP, PIN, or password with anyone — OneTimeX staff will never ask for them.
              </p>
              <p style="margin:0;font-size:12px;color:#94a3b8;line-height:1.5;">
                Need help? Contact <a href="mailto:connect@onetimex.in" style="color:#2563eb;text-decoration:none;font-weight:600;">connect@onetimex.in</a> &middot; <a href="${OTX_FRONTEND_URL}" style="color:#2563eb;text-decoration:none;font-weight:600;">onetimex.in</a><br />
                &copy; 2026 OneTimeX Financial Services. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export default "";
