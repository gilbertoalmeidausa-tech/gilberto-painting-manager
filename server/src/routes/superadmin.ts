import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { and, count, desc, eq, gte, ilike, inArray, lte } from 'drizzle-orm'
import { z } from 'zod'
import { randomBytes } from 'crypto'
import { db } from '../db'
import {
  organizations,
  organizationSettings,
  organizationMembers,
  users,
  clients,
  projects,
  proposals,
  contracts,
  invoices,
} from '../db/schema'
import { authGuard } from '../middleware/auth'
import { superAdminGuard } from '../middleware/superadmin'
import { createAuditLog } from '../lib/audit'
import { hashPassword, signAccessToken } from '../lib/auth'
import { HttpError } from '../lib/errors'

const superadminRoutes = new Hono()
superadminRoutes.use('*', authGuard, superAdminGuard)

// Documented plan prices (cents/month) — Stripe is the source of truth for
// actual charges; these are used only for the MRR/ARR dashboard estimate.
const PLAN_MONTHLY_CENTS: Record<string, number> = {
  free_trial: 0,
  basic: 2900,
  pro: 5900,
  team: 9900,
}

// ─── Platform stats ───────────────────────────────────────────────────────────

superadminRoutes.get('/stats', async (c) => {
  const [[userCount], [orgCount], statusRows, activePaidRows] = await Promise.all([
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(organizations),
    db
      .select({ planStatus: organizations.planStatus, value: count() })
      .from(organizations)
      .groupBy(organizations.planStatus),
    db
      .select({ plan: organizations.plan, value: count() })
      .from(organizations)
      .where(eq(organizations.planStatus, 'active'))
      .groupBy(organizations.plan),
  ])

  const byStatus: Record<string, number> = {}
  for (const row of statusRows) byStatus[row.planStatus] = row.value

  const mrrCents = activePaidRows.reduce(
    (sum, row) => sum + (PLAN_MONTHLY_CENTS[row.plan] ?? 0) * row.value,
    0,
  )

  return c.json({
    data: {
      totalUsers: userCount.value,
      totalOrganizations: orgCount.value,
      trialing: byStatus.trialing ?? 0,
      active: byStatus.active ?? 0,
      pastDue: byStatus.past_due ?? 0,
      canceled: byStatus.canceled ?? 0,
      paused: byStatus.paused ?? 0,
      mrrCents,
      arrCents: mrrCents * 12,
    },
  })
})

// ─── List organizations (subscribers) ─────────────────────────────────────────

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  plan: z.enum(['free_trial', 'basic', 'pro', 'team']).optional(),
  planStatus: z.enum(['trialing', 'active', 'past_due', 'canceled', 'paused']).optional(),
  isActive: z.enum(['true', 'false']).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  search: z.string().optional(),
})

superadminRoutes.get('/organizations', zValidator('query', listQuerySchema), async (c) => {
  const q = c.req.valid('query')

  const conditions = []
  if (q.plan) conditions.push(eq(organizations.plan, q.plan))
  if (q.planStatus) conditions.push(eq(organizations.planStatus, q.planStatus))
  if (q.isActive) conditions.push(eq(organizations.isActive, q.isActive === 'true'))
  if (q.dateFrom) {
    const from = new Date(q.dateFrom)
    if (!isNaN(from.getTime())) conditions.push(gte(organizations.createdAt, from))
  }
  if (q.dateTo) {
    const to = new Date(q.dateTo)
    if (!isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999)
      conditions.push(lte(organizations.createdAt, to))
    }
  }
  if (q.search) conditions.push(ilike(organizations.name, `%${q.search}%`))

  const where = conditions.length ? and(...conditions) : undefined

  const [[total], orgs] = await Promise.all([
    db.select({ value: count() }).from(organizations).where(where),
    db
      .select()
      .from(organizations)
      .where(where)
      .orderBy(desc(organizations.createdAt))
      .limit(q.limit)
      .offset((q.page - 1) * q.limit),
  ])

  const orgIds = orgs.map((o) => o.id)
  if (orgIds.length === 0) {
    return c.json({ data: [], meta: { page: q.page, limit: q.limit, total: total.value } })
  }

  const countsFor = (table: typeof proposals | typeof contracts | typeof invoices | typeof clients | typeof projects) =>
    db
      .select({ orgId: table.organizationId, value: count() })
      .from(table)
      .where(inArray(table.organizationId, orgIds))
      .groupBy(table.organizationId)

  const [owners, settings, proposalCounts, contractCounts, invoiceCounts, clientCounts, projectCounts, memberCounts] =
    await Promise.all([
      db.query.organizationMembers.findMany({
        where: and(
          inArray(organizationMembers.organizationId, orgIds),
          eq(organizationMembers.role, 'owner'),
        ),
        with: { user: true },
      }),
      db.query.organizationSettings.findMany({
        where: inArray(organizationSettings.organizationId, orgIds),
      }),
      countsFor(proposals),
      countsFor(contracts),
      countsFor(invoices),
      countsFor(clients),
      countsFor(projects),
      db
        .select({ orgId: organizationMembers.organizationId, value: count() })
        .from(organizationMembers)
        .where(inArray(organizationMembers.organizationId, orgIds))
        .groupBy(organizationMembers.organizationId),
    ])

  const toMap = (rows: { orgId: string; value: number }[]) =>
    Object.fromEntries(rows.map((r) => [r.orgId, r.value]))
  const proposalMap = toMap(proposalCounts)
  const contractMap = toMap(contractCounts)
  const invoiceMap = toMap(invoiceCounts)
  const clientMap = toMap(clientCounts)
  const projectMap = toMap(projectCounts)
  const memberMap = toMap(memberCounts)
  const ownerMap = new Map(owners.map((m) => [m.organizationId, m]))
  const settingsMap = new Map(settings.map((s) => [s.organizationId, s]))

  const data = orgs.map((org) => {
    const owner = ownerMap.get(org.id)
    const setting = settingsMap.get(org.id)
    return {
      id: org.id,
      name: org.name,
      plan: org.plan,
      planStatus: org.planStatus,
      billingCycle: org.billingCycle,
      isActive: org.isActive,
      trialEndsAt: org.trialEndsAt,
      currentPeriodEndsAt: org.currentPeriodEndsAt,
      hasStripeCustomer: !!org.stripeCustomerId,
      createdAt: org.createdAt,
      owner: owner
        ? {
            id: owner.user.id,
            name: owner.user.name,
            email: owner.user.email,
            isActive: owner.isActive,
            lastLoginAt: owner.user.lastLoginAt,
          }
        : null,
      company: setting
        ? {
            companyName: setting.companyName,
            phone: setting.phone,
            email: setting.email,
            city: setting.city,
            state: setting.state,
          }
        : null,
      counts: {
        proposals: proposalMap[org.id] ?? 0,
        contracts: contractMap[org.id] ?? 0,
        invoices: invoiceMap[org.id] ?? 0,
        clients: clientMap[org.id] ?? 0,
        projects: projectMap[org.id] ?? 0,
        members: memberMap[org.id] ?? 0,
      },
    }
  })

  return c.json({ data, meta: { page: q.page, limit: q.limit, total: total.value } })
})

// ─── Activate / deactivate (block) an organization ───────────────────────────

superadminRoutes.patch(
  '/organizations/:orgId',
  zValidator('json', z.object({ isActive: z.boolean() })),
  async (c) => {
    const adminUserId = c.get('userId' as never) as string
    const { orgId } = c.req.param()
    const { isActive } = c.req.valid('json')

    const org = await db.query.organizations.findFirst({
      where: eq(organizations.id, orgId),
    })
    if (!org) throw new HttpError(404, 'Organization not found')

    const [updated] = await db
      .update(organizations)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(organizations.id, orgId))
      .returning()

    // Blocking must take effect immediately: revoke refresh tokens of all
    // members so sessions cannot silently renew (access tokens expire in ≤15m).
    if (!isActive) {
      const members = await db.query.organizationMembers.findMany({
        where: eq(organizationMembers.organizationId, orgId),
      })
      const memberUserIds = members.map((m) => m.userId)
      if (memberUserIds.length > 0) {
        await db
          .update(users)
          .set({ refreshToken: null, refreshTokenExpiresAt: null })
          .where(inArray(users.id, memberUserIds))
      }
    }

    await createAuditLog({
      orgId,
      userId: adminUserId,
      action: isActive ? 'superadmin.organization.activated' : 'superadmin.organization.deactivated',
      resourceType: 'organization',
      resourceId: orgId,
      before: { isActive: org.isActive },
      after: { isActive },
    })

    return c.json({ data: { id: updated.id, isActive: updated.isActive } })
  },
)

// ─── Impersonate an organization's owner (support access) ────────────────────

superadminRoutes.post('/organizations/:orgId/impersonate', async (c) => {
  const adminUserId = c.get('userId' as never) as string
  const { orgId } = c.req.param()

  const org = await db.query.organizations.findFirst({
    where: eq(organizations.id, orgId),
  })
  if (!org) throw new HttpError(404, 'Organization not found')

  const owner = await db.query.organizationMembers.findFirst({
    where: and(
      eq(organizationMembers.organizationId, orgId),
      eq(organizationMembers.role, 'owner'),
    ),
    with: { user: true },
  })
  if (!owner) throw new HttpError(404, 'Organization has no owner')

  // 15-minute access token only — no refresh token, so the support session
  // expires on its own and never displaces the owner's real session.
  const accessToken = await signAccessToken({
    sub: owner.user.id,
    orgId: org.id,
    role: 'owner',
    plan: org.plan,
  })

  await createAuditLog({
    orgId,
    userId: adminUserId,
    action: 'superadmin.impersonation.started',
    resourceType: 'organization',
    resourceId: orgId,
    after: { impersonatedUserId: owner.user.id, impersonatedEmail: owner.user.email },
  })

  return c.json({
    data: {
      accessToken,
      user: {
        id: owner.user.id,
        name: owner.user.name,
        email: owner.user.email,
        orgId: org.id,
        orgName: org.name,
        role: 'owner' as const,
        plan: org.plan,
        planStatus: org.planStatus,
        trialEndsAt: org.trialEndsAt,
      },
    },
  })
})

// ─── Reset a user's password (temporary password) ────────────────────────────

superadminRoutes.post('/users/:userId/reset-password', async (c) => {
  const adminUserId = c.get('userId' as never) as string
  const { userId } = c.req.param()

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user) throw new HttpError(404, 'User not found')

  // 12-char temp password, unambiguous alphabet (no 0/O, 1/l/I)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  const bytes = randomBytes(12)
  const tempPassword = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')

  const passwordHash = await hashPassword(tempPassword)
  await db
    .update(users)
    .set({
      passwordHash,
      // Force re-login everywhere: old sessions must not survive a reset
      refreshToken: null,
      refreshTokenExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))

  const membership = await db.query.organizationMembers.findFirst({
    where: eq(organizationMembers.userId, userId),
    orderBy: (t, { desc: descFn }) => [descFn(t.createdAt)],
  })
  if (membership) {
    await createAuditLog({
      orgId: membership.organizationId,
      userId: adminUserId,
      action: 'superadmin.user.password_reset',
      resourceType: 'user',
      resourceId: userId,
    })
  }

  // Plaintext returned exactly once so the admin can hand it to the user.
  return c.json({ data: { userId, tempPassword } })
})

export { superadminRoutes }
