import { env } from '../env'

const RESEND_ENDPOINT = 'https://api.resend.com/emails'

function fromAddress(): string {
  // Prefer an explicit EMAIL_FROM; fall back to the legacy SMTP_FROM default.
  return env.EMAIL_FROM || env.SMTP_FROM || 'noreply@dwelpro.com'
}

export interface SendEmailResult {
  sent: boolean
  skipped?: boolean
  error?: string
}

/**
 * Sends an email via Resend's HTTP API. No SDK dependency — plain fetch.
 * If RESEND_API_KEY is not configured, it logs and returns { skipped: true }
 * so that flows (e.g. forgot-password) never crash in dev/preview.
 */
export async function sendEmail(opts: {
  to: string
  subject: string
  html: string
  text?: string
}): Promise<SendEmailResult> {
  if (!env.RESEND_API_KEY) {
    console.warn(
      `[email] RESEND_API_KEY not set — skipping send to ${opts.to} ("${opts.subject}")`,
    )
    return { sent: false, skipped: true }
  }

  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress(),
        to: [opts.to],
        subject: opts.subject,
        html: opts.html,
        ...(opts.text ? { text: opts.text } : {}),
      }),
    })

    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      console.error(`[email] Resend responded ${res.status}: ${detail}`)
      return { sent: false, error: `Resend error ${res.status}` }
    }
    return { sent: true }
  } catch (err) {
    console.error('[email] send failed:', (err as Error).message)
    return { sent: false, error: (err as Error).message }
  }
}

/** Password-reset email with a link back to the app's reset page. */
export async function sendPasswordResetEmail(
  to: string,
  name: string,
  resetUrl: string,
): Promise<SendEmailResult> {
  const subject = 'Reset your DwelPro password'
  const html = `
  <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827">
    <h2 style="margin:0 0 16px">Reset your password</h2>
    <p style="margin:0 0 12px">Hi ${escapeHtml(name) || 'there'},</p>
    <p style="margin:0 0 16px">We received a request to reset your DwelPro password. Click the button below to choose a new one. This link expires in 1 hour.</p>
    <p style="margin:0 0 24px">
      <a href="${resetUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Reset password</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#6b7280">If the button doesn't work, copy and paste this link:</p>
    <p style="margin:0 0 16px;font-size:13px;word-break:break-all"><a href="${resetUrl}" style="color:#4f46e5">${resetUrl}</a></p>
    <p style="margin:0;font-size:13px;color:#6b7280">If you didn't request this, you can safely ignore this email — your password won't change.</p>
  </div>`
  const text = `Reset your DwelPro password\n\nOpen this link to choose a new password (expires in 1 hour):\n${resetUrl}\n\nIf you didn't request this, ignore this email.`
  return sendEmail({ to, subject, html, text })
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
