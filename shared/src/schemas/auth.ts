import { z } from 'zod'
import { roleSchema, planSchema } from './common'

export const registerSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().toLowerCase(),
  password: z.string().min(8).max(72),
  companyName: z.string().min(2).max(150),
})

export type RegisterInput = z.infer<typeof registerSchema>

export const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
})

export type LoginInput = z.infer<typeof loginSchema>

// ─── Change password (authenticated) ────────────────────────────────────────
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'Must be at least 8 characters').max(72),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'New password must be different from the current one',
    path: ['newPassword'],
  })

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>

// ─── Forgot password (request reset email) ───────────────────────────────────
export const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email').toLowerCase(),
})

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>

// ─── Reset password (consume token) ──────────────────────────────────────────
export const resetPasswordSchema = z
  .object({
    token: z.string().min(10, 'Invalid or missing token'),
    newPassword: z.string().min(8, 'Must be at least 8 characters').max(72),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>

export const authUserSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string().email(),
  orgId: z.string().uuid(),
  orgName: z.string(),
  role: roleSchema,
  plan: planSchema,
})

export type AuthUser = z.infer<typeof authUserSchema>

export interface JwtPayload {
  sub: string
  orgId: string
  role: string
  plan: string
  exp: number
  iat: number
}
