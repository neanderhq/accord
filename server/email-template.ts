// One layout for every transactional email: the company's logo and name, clear heading, short details,
// a prominent action button, a small footer, and a matching plain-text fallback.
export const PRODUCT_NAME = "Neander E-Signatures";

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const copy: Record<string, { heading: string; action: string }> = {
  signing_request: { heading: "Signature requested", action: "Review and sign" },
  link_reissue: { heading: "Your new signing link", action: "Review and sign" },
  reminder: { heading: "Reminder: your signature is still needed", action: "Review and sign" },
  signing_start_verification: { heading: "Confirm your email", action: "Continue to signing" },
  signing_cancelled: { heading: "You no longer need to sign", action: "Open" },
  sent_copy: { heading: "A copy for you", action: "View documents" },
  external_completion_copy: { heading: "Signed PDFs are ready", action: "Download PDFs" },
  completion_copy: { heading: "Your signed documents are ready", action: "Download documents" },
  sender_notification: { heading: "Envelope update", action: "View envelope" },
  staff_invite: { heading: "You're invited to a workspace", action: "Accept invitation" },
  password_reset: { heading: "Reset your password", action: "Choose a new password" },
};

const white = "#ffffff";

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function webUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password ? value : null;
  } catch {
    return null;
  }
}

export function renderEmail(v: {
  kind: string;
  subject: string;
  text: string;
  actionUrl?: string;
  company?: string;
  brandColor?: string | null;
  /** A web address. Mail programs leave out a picture that is written into the email itself. */
  logo?: string | null;
}) {
  // The workflow URL ends the text: after a colon, or on its own.
  // A URL elsewhere is part of the message copy, such as an envelope title.
  const suffix = v.text.match(/(?::[ \t]+|\n\n)(https?:\/\/\S+)\s*$/);
  const url = webUrl(v.actionUrl ?? suffix?.[1]);
  const body = url && suffix?.[1] === url ? v.text.slice(0, suffix.index) : v.text;
  const title = v.subject.replace(/^(Reminder: )?(Signature requested|No signature needed|Completed documents|Envelope \w+): /, "");
  const detail = title !== v.subject && !body.includes(title) ? title : "";
  const c = copy[v.kind] ?? { heading: v.subject, action: "Open" };
  const company = v.company?.trim() || PRODUCT_NAME;
  const color = /^#[0-9a-fA-F]{6}$/.test(v.brandColor ?? "") ? v.brandColor! : "#2563eb";
  const whiteContrast = 1.05 / (luminance(color) + 0.05);
  const actionInk = whiteContrast >= 4.5 ? white : "#000000";
  const brandInk = whiteContrast >= 4.5 ? color : "#111827";
  const actionBorder = actionInk === white ? color : actionInk;
  const logo = webUrl(v.logo ?? undefined)
    ? `<img src="${escapeHtml(v.logo!)}" alt="" height="32" style="display:block;height:32px;max-width:100%;margin:0 0 12px"/>`
    : "";
  const footer = `Sent by ${PRODUCT_NAME} on behalf of ${company}. ${url ? "This link is personal: please do not forward this email. " : ""}If you were not expecting it, you can ignore it.`;
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(v.subject)}</title>
<style>[data-email-action]:focus{outline:2px solid #1d4ed8;outline-offset:3px}</style></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2937">
<div data-email-preview aria-hidden="true" style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(c.heading)} · ${escapeHtml(company)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;table-layout:fixed;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;max-width:560px;background:#ffffff;border-radius:12px;border-top:4px solid ${color}">
<tr><td style="padding:24px 24px 8px">${logo}<div style="font-size:15px;line-height:1.4;font-weight:600;color:${brandInk};${wrap}">${escapeHtml(company)}</div></td></tr>
<tr><td style="padding:8px 24px 0;${wrap}"><h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#111827">${escapeHtml(c.heading)}</h1>
${detail ? `<p style="margin:0 0 8px;font-size:15px;line-height:1.6;font-weight:600;color:#111827">${escapeHtml(detail)}</p>` : ""}
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#374151;white-space:pre-line">${escapeHtml(body)}</p></td></tr>
${url ? `<tr><td style="padding:0 24px 24px"><a href="${escapeHtml(url)}" data-email-action style="display:inline-block;background:${color};color:${actionInk};border:1px solid ${actionBorder};text-decoration:none;font-weight:600;font-size:15px;line-height:20px;padding:12px 22px;border-radius:8px">${escapeHtml(c.action)}</a>
<p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#6b7280">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all;color:#374151">${escapeHtml(url)}</span></p></td></tr>` : ""}
<tr><td style="padding:16px 24px 20px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#6b7280;${wrap}">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  const sections = [company, c.heading, [detail, body].filter(Boolean).join("\n")];
  if (url) sections.push(`${c.action}: ${url}`);
  sections.push(`--\n${footer}`);
  return { html, text: sections.filter(Boolean).join("\n\n") };
}
