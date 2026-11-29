import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { authRoutes } from './auth'
import '../db' // ensure the db module initializes with the test DATABASE_URL

const STAMP = Date.now()
const EMAIL = `vitest_${STAMP}@example.com`
const COMPANY = `Vitest Co ${STAMP}`
const PW_INITIAL = 'initialPass1'
const PW_CHANGED = 'changedPass2'
const PW_RESET = 'resetPass345'

type ResendCall = { url: string; body: Record<string, unknown> }
const resendCalls: ResendCall[] = []

beforeAll(() => {
  // Mock only outbound HTTP (Resend). In-process app.request and the Postgres
  // socket are untouched.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init: { body: string }) => {
      resendCalls.push({ url: String(url), body: JSON.parse(init.body) })
      return new Response(JSON.stringify({ id: 'test-email' }), { status: 200 })
    }),
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
})

async function post(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await authRoutes.request(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => ({}))) as any
  return { status: res.status, json }
}

let accessToken = ''

describe('Account password flows', () => {
  it('registers a user', async () => {
    const { status, json } = await post('/register', {
      name: 'Vitest User',
      email: EMAIL,
      password: PW_INITIAL,
      companyName: COMPANY,
    })
    expect(status).toBe(201)
    accessToken = json.data.accessToken
    expect(accessToken).toBeTruthy()
  })

  it('rejects change-password when the current password is wrong', async () => {
    const { status, json } = await post(
      '/change-password',
      { currentPassword: 'wrongwrong', newPassword: PW_CHANGED, confirmPassword: PW_CHANGED },
      accessToken,
    )
    expect(status).toBe(400)
    expect(String(json.error)).toMatch(/current password/i)
  })

  it('changes the password when the current password is correct', async () => {
    const { status, json } = await post(
      '/change-password',
      { currentPassword: PW_INITIAL, newPassword: PW_CHANGED, confirmPassword: PW_CHANGED },
      accessToken,
    )
    expect(status).toBe(200)
    expect(json.data.success).toBe(true)
    expect(json.data.accessToken).toBeTruthy()
  })

  it('old password no longer works at login', async () => {
    const { status } = await post('/login', { email: EMAIL, password: PW_INITIAL })
    expect(status).toBe(401)
  })

  it('new password works at login', async () => {
    const { status } = await post('/login', { email: EMAIL, password: PW_CHANGED })
    expect(status).toBe(200)
  })

  it('forgot-password sends a Resend email with an https://dwelpro.com reset link', async () => {
    resendCalls.length = 0
    const { status, json } = await post('/forgot-password', { email: EMAIL })
    expect(status).toBe(200)
    expect(json.data.success).toBe(true)

    expect(resendCalls).toHaveLength(1)
    const call = resendCalls[0]
    expect(call.url).toBe('https://api.resend.com/emails')
    expect(String(call.body.from)).toContain('dwelpro.com')
    expect(call.body.to).toContain(EMAIL)
    const content = `${call.body.html} ${call.body.text}`
    expect(content).toContain('https://dwelpro.com/reset-password?token=')
    // No other domain should leak into the link.
    expect(content).not.toMatch(/railway\.app\/reset-password/)
    expect(content).not.toMatch(/localhost/)
  })

  it('does not reveal whether an unknown email exists (no email sent)', async () => {
    resendCalls.length = 0
    const { status } = await post('/forgot-password', {
      email: `nobody_${STAMP}@example.com`,
    })
    expect(status).toBe(200)
    expect(resendCalls).toHaveLength(0)
  })

  it('resets the password with the emailed token; old rejected, token single-use', async () => {
    resendCalls.length = 0
    await post('/forgot-password', { email: EMAIL })
    const content = `${resendCalls[0].body.html} ${resendCalls[0].body.text}`
    const match = content.match(/reset-password\?token=([a-f0-9]+)/)
    expect(match).toBeTruthy()
    const token = match![1]

    const reset = await post('/reset-password', {
      token,
      newPassword: PW_RESET,
      confirmPassword: PW_RESET,
    })
    expect(reset.status).toBe(200)

    // New (reset) password works.
    expect((await post('/login', { email: EMAIL, password: PW_RESET })).status).toBe(200)
    // Previous (changed) password no longer works.
    expect((await post('/login', { email: EMAIL, password: PW_CHANGED })).status).toBe(401)
    // Token cannot be reused.
    const reuse = await post('/reset-password', {
      token,
      newPassword: 'another123',
      confirmPassword: 'another123',
    })
    expect(reuse.status).toBe(400)
  })

  it('rejects an unknown/invalid reset token', async () => {
    const { status } = await post('/reset-password', {
      token: 'deadbeef'.repeat(8),
      newPassword: 'another123',
      confirmPassword: 'another123',
    })
    expect(status).toBe(400)
  })
})
