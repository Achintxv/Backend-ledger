import nodemailer, { type Transporter } from "nodemailer";
import { env, isTest } from "../config/env";
import { logger } from "../utils/logger";
import { formatMinor } from "../utils/money";

let transporter: Transporter | null | undefined;

/** Created lazily. Returns null (emails skipped) in tests or when OAuth credentials are not configured. */
function getTransporter(): Transporter | null {
  if (transporter !== undefined) return transporter;
  const { EMAIL_USER, CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN } = env;
  if (isTest || !EMAIL_USER || !CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) {
    transporter = null;
    return null;
  }
  transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      type: "OAuth2",
      user: EMAIL_USER,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      refreshToken: REFRESH_TOKEN,
    },
  });
  return transporter;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendEmail(to: string, subject: string, text: string, html: string): Promise<void> {
  const t = getTransporter();
  if (!t) {
    logger.debug({ to, subject }, "Email skipped (no transport configured)");
    return;
  }
  const info = await t.sendMail({ from: `"Backend Ledger" <${env.EMAIL_USER}>`, to, subject, text, html });
  logger.info({ messageId: info.messageId }, "Email sent");
}

export async function sendRegistrationEmail(to: string, name: string): Promise<void> {
  const text = `Hello ${name},\n\nThank you for registering at Backend Ledger. We're excited to have you on board!\n\nBest regards,\nThe Backend Ledger Team`;
  const html = `<p>Hello ${escapeHtml(name)},</p><p>Thank you for registering at Backend Ledger. We're excited to have you on board!</p><p>Best regards,<br/>The Backend Ledger Team</p>`;
  await sendEmail(to, "Welcome to Backend Ledger!", text, html);
}

export async function sendTransferSentEmail(
  to: string,
  name: string,
  amountMinor: number,
  currency: string,
  toAccountId: string,
): Promise<void> {
  const amount = formatMinor(amountMinor, currency);
  const text = `Hello ${name},\n\nYou sent ${amount} to account ${toAccountId}.\n\nThe Backend Ledger Team`;
  const html = `<p>Hello ${escapeHtml(name)},</p><p>You sent <strong>${escapeHtml(amount)}</strong> to account ${escapeHtml(toAccountId)}.</p><p>The Backend Ledger Team</p>`;
  await sendEmail(to, "Transfer successful", text, html);
}

export async function sendTransferReceivedEmail(
  to: string,
  name: string,
  amountMinor: number,
  currency: string,
  fromAccountId: string,
): Promise<void> {
  const amount = formatMinor(amountMinor, currency);
  const text = `Hello ${name},\n\nYou received ${amount} from account ${fromAccountId}.\n\nThe Backend Ledger Team`;
  const html = `<p>Hello ${escapeHtml(name)},</p><p>You received <strong>${escapeHtml(amount)}</strong> from account ${escapeHtml(fromAccountId)}.</p><p>The Backend Ledger Team</p>`;
  await sendEmail(to, "You received money", text, html);
}
