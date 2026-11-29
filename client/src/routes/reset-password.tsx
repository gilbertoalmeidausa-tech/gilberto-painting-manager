import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useState } from 'react'
import { resetPassword } from '../lib/auth'
import { ApiError } from '../lib/api'
import { Spinner } from '../components/Spinner'
import { PasswordInput } from '../components/PasswordInput'

export const Route = createFileRoute('/reset-password')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token: typeof search.token === 'string' ? search.token : undefined,
  }),
  component: ResetPasswordPage,
})

const formSchema = z
  .object({
    newPassword: z.string().min(8, 'Must be at least 8 characters').max(72),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
type FormValues = z.infer<typeof formSchema>

function ResetPasswordPage() {
  const { token } = Route.useSearch()
  const navigate = useNavigate()
  const [serverError, setServerError] = useState('')
  const [done, setDone] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) })

  async function onSubmit(values: FormValues) {
    setServerError('')
    if (!token) {
      setServerError('This reset link is invalid. Please request a new one.')
      return
    }
    try {
      await resetPassword({ token, ...values })
      setDone(true)
    } catch (err) {
      setServerError(
        err instanceof ApiError
          ? err.message
          : 'Could not reset password. Please try again.',
      )
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="card p-8 w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold text-gray-900">Set a new password</h1>
          <p className="text-gray-500 mt-1 text-sm">Choose a strong new password.</p>
        </div>

        {!token && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 mb-4">
            This reset link is missing its token or is invalid.{' '}
            <Link to="/forgot-password" className="font-medium underline">
              Request a new one
            </Link>
            .
          </div>
        )}

        {done ? (
          <div className="space-y-6 text-center">
            <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-700">
              Your password has been changed successfully. You can now sign in with
              your new password.
            </div>
            <button
              onClick={() => navigate({ to: '/login', replace: true })}
              className="btn-primary w-full justify-center"
            >
              Go to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {serverError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {serverError}
              </div>
            )}

            <div>
              <label className="label">New password</label>
              <PasswordInput
                {...register('newPassword')}
                autoComplete="new-password"
                placeholder="••••••••"
              />
              {errors.newPassword && (
                <p className="mt-1 text-xs text-red-600">{errors.newPassword.message}</p>
              )}
            </div>

            <div>
              <label className="label">Confirm new password</label>
              <PasswordInput
                {...register('confirmPassword')}
                autoComplete="new-password"
                placeholder="••••••••"
              />
              {errors.confirmPassword && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.confirmPassword.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !token}
              className="btn-primary w-full justify-center"
            >
              {isSubmitting ? <Spinner size="sm" /> : 'Reset password'}
            </button>

            <p className="text-center text-sm text-gray-500">
              <Link to="/login" className="text-brand-600 font-medium hover:underline">
                Back to sign in
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  )
}
