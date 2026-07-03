import type { MiddlewareHandler } from 'hono'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { users } from '../db/schema'
import { env } from '../env'

const superAdminEmails = () =>
  env.SUPER_ADMIN_EMAILS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)

export function isSuperAdminEmail(email: string): boolean {
  return superAdminEmails().includes(email.toLowerCase())
}

// Must run after authGuard. Grants access only to platform owners
// (emails listed in SUPER_ADMIN_EMAILS) — this is cross-tenant access,
// stronger than the per-organization `owner`/`admin` roles.
export const superAdminGuard: MiddlewareHandler = async (c, next) => {
  const userId = c.get('userId' as never) as string | undefined
  if (!userId) return c.json({ error: 'Unauthorized' }, 401)

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || !isSuperAdminEmail(user.email)) {
    return c.json({ error: 'Forbidden' }, 403)
  }

  await next()
}
