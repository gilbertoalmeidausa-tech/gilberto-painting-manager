import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import {
  ShieldCheck, Users, Building2, TimerReset, BadgeCheck, AlertTriangle,
  XCircle, DollarSign, KeyRound, Ban, CheckCircle2, Copy, Check, Eye,
} from 'lucide-react'
import { apiFetch } from '../../lib/api'
import { formatCents, formatDate } from '../../lib/formatters'
import { Modal } from '../../components/Modal'
import { EmptyState } from '../../components/EmptyState'
import { Spinner } from '../../components/Spinner'
import { Pagination } from '../../components/Pagination'
import { useAuth } from '../../hooks/useAuth'

export const Route = createFileRoute('/_app/admin')({
  component: AdminPage,
})

interface PlatformStats {
  totalUsers: number
  totalOrganizations: number
  trialing: number
  active: number
  pastDue: number
  canceled: number
  paused: number
  mrrCents: number
  arrCents: number
}

interface AdminOrg {
  id: string
  name: string
  plan: string
  planStatus: string
  billingCycle: string
  isActive: boolean
  trialEndsAt: string | null
  currentPeriodEndsAt: string | null
  hasStripeCustomer: boolean
  createdAt: string
  owner: { id: string; name: string; email: string; isActive: boolean; lastLoginAt: string | null } | null
  company: { companyName: string; phone: string; email: string; city: string; state: string } | null
  counts: { proposals: number; contracts: number; invoices: number; clients: number; projects: number; members: number }
}

const STATUS_COLORS: Record<string, string> = {
  trialing: 'bg-blue-100 text-blue-700',
  active: 'bg-green-100 text-green-700',
  past_due: 'bg-amber-100 text-amber-700',
  canceled: 'bg-red-100 text-red-700',
  paused: 'bg-gray-100 text-gray-700',
}

const PLAN_LABELS: Record<string, string> = {
  free_trial: 'Trial',
  basic: 'Basic',
  pro: 'Pro',
  team: 'Team',
}

function StatCard({ icon: Icon, label, value, accent }: {
  icon: React.ElementType
  label: string
  value: string | number
  accent?: string
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-gray-500">
        <Icon className={`h-4 w-4 ${accent ?? ''}`} />
        <span className="text-xs font-medium">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-bold text-gray-900">{value}</p>
    </div>
  )
}

function TempPasswordModal({ result, onClose }: {
  result: { userName: string; tempPassword: string } | null
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    if (!result) return
    await navigator.clipboard.writeText(result.tempPassword)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Modal open={!!result} onClose={onClose} title="Temporary Password">
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          New temporary password for <span className="font-medium text-gray-900">{result?.userName}</span>.
          Share it with the user through a secure channel — it is shown only once.
        </p>
        <div className="flex items-center gap-2 rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
          <code className="flex-1 font-mono text-lg text-gray-900 select-all">{result?.tempPassword}</code>
          <button onClick={copy} className="rounded p-1.5 text-gray-500 hover:bg-gray-200" title="Copy">
            {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
        <p className="text-xs text-gray-500">All existing sessions of this user were signed out.</p>
        <div className="flex justify-end pt-2">
          <button onClick={onClose} className="btn-primary">Done</button>
        </div>
      </div>
    </Modal>
  )
}

function AdminPage() {
  const { user, isLoading: authLoading, impersonate } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const [page, setPage] = useState(1)
  const [planStatus, setPlanStatus] = useState('')
  const [plan, setPlan] = useState('')
  const [activeFilter, setActiveFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')
  const [tempPw, setTempPw] = useState<{ userName: string; tempPassword: string } | null>(null)

  // Only the platform admin may see this page
  useEffect(() => {
    if (!authLoading && user && !user.isSuperAdmin) {
      navigate({ to: '/dashboard', replace: true })
    }
  }, [authLoading, user, navigate])

  const { data: stats } = useQuery({
    queryKey: ['superadmin-stats'],
    queryFn: () => apiFetch<{ data: PlatformStats }>('/api/superadmin/stats'),
    enabled: !!user?.isSuperAdmin,
  })

  const params = new URLSearchParams()
  params.set('page', String(page))
  params.set('limit', '25')
  if (planStatus) params.set('planStatus', planStatus)
  if (plan) params.set('plan', plan)
  if (activeFilter) params.set('isActive', activeFilter)
  if (dateFrom) params.set('dateFrom', dateFrom)
  if (dateTo) params.set('dateTo', dateTo)
  if (search) params.set('search', search)

  const { data: orgsData, isLoading } = useQuery({
    queryKey: ['superadmin-orgs', page, planStatus, plan, activeFilter, dateFrom, dateTo, search],
    queryFn: () =>
      apiFetch<{ data: AdminOrg[]; meta: { page: number; limit: number; total: number } }>(
        `/api/superadmin/organizations?${params.toString()}`,
      ),
    enabled: !!user?.isSuperAdmin,
  })

  const toggleActiveMutation = useMutation({
    mutationFn: ({ orgId, isActive }: { orgId: string; isActive: boolean }) =>
      apiFetch(`/api/superadmin/organizations/${orgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['superadmin-orgs'] })
      qc.invalidateQueries({ queryKey: ['superadmin-stats'] })
    },
  })

  const resetPasswordMutation = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<{ data: { userId: string; tempPassword: string } }>(
        `/api/superadmin/users/${userId}/reset-password`,
        { method: 'POST' },
      ),
  })

  const impersonateMutation = useMutation({
    mutationFn: (orgId: string) =>
      apiFetch<{ data: Parameters<typeof impersonate>[0] }>(
        `/api/superadmin/organizations/${orgId}/impersonate`,
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      impersonate(res.data)
      navigate({ to: '/dashboard' })
    },
  })

  if (authLoading || !user?.isSuperAdmin) return null

  const orgs = orgsData?.data ?? []
  const meta = orgsData?.meta

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-brand-600" />
          <h1 className="text-2xl font-bold text-gray-900">Platform Admin</h1>
        </div>
        <p className="text-sm text-gray-500 mt-1">All subscribers across the platform</p>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard icon={Users} label="Total Users" value={stats.data.totalUsers} />
          <StatCard icon={Building2} label="Companies" value={stats.data.totalOrganizations} />
          <StatCard icon={TimerReset} label="Trialing" value={stats.data.trialing} accent="text-blue-500" />
          <StatCard icon={BadgeCheck} label="Paid Active" value={stats.data.active} accent="text-green-500" />
          <StatCard icon={AlertTriangle} label="Past Due" value={stats.data.pastDue} accent="text-amber-500" />
          <StatCard icon={XCircle} label="Canceled" value={stats.data.canceled} accent="text-red-500" />
          <StatCard icon={DollarSign} label="MRR" value={formatCents(stats.data.mrrCents)} accent="text-green-500" />
          <StatCard icon={DollarSign} label="ARR" value={formatCents(stats.data.arrCents)} accent="text-green-500" />
        </div>
      )}

      {/* Filters */}
      <div className="card p-4 grid grid-cols-2 md:grid-cols-6 gap-3">
        <input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          placeholder="Search company…"
          className="input col-span-2"
        />
        <select value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1) }} className="input">
          <option value="">All plans</option>
          <option value="free_trial">Trial</option>
          <option value="basic">Basic</option>
          <option value="pro">Pro</option>
          <option value="team">Team</option>
        </select>
        <select value={planStatus} onChange={(e) => { setPlanStatus(e.target.value); setPage(1) }} className="input">
          <option value="">All statuses</option>
          <option value="trialing">Trialing</option>
          <option value="active">Active</option>
          <option value="past_due">Past due</option>
          <option value="canceled">Canceled</option>
          <option value="paused">Paused</option>
        </select>
        <select value={activeFilter} onChange={(e) => { setActiveFilter(e.target.value); setPage(1) }} className="input">
          <option value="">Blocked + active</option>
          <option value="true">Not blocked</option>
          <option value="false">Blocked</option>
        </select>
        <div className="flex gap-2 col-span-2 md:col-span-1">
          <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1) }} className="input" title="Signed up from" />
          <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1) }} className="input" title="Signed up until" />
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="flex justify-center py-16"><Spinner size="lg" /></div>
      ) : orgs.length === 0 ? (
        <EmptyState icon={Building2} title="No subscribers match these filters" />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Company / Owner</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Contact</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Plan</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Status</th>
                  <th className="text-center px-4 py-3 font-medium text-gray-500" title="Proposals / Contracts / Invoices">P / C / I</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Signed up</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-500">Last access</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {orgs.map((org) => (
                  <tr key={org.id} className={`hover:bg-gray-50 ${!org.isActive ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">
                        {org.name}
                        {!org.isActive && (
                          <span className="ml-2 badge bg-red-100 text-red-700">Blocked</span>
                        )}
                      </p>
                      {org.owner && (
                        <p className="text-xs text-gray-500">{org.owner.name} · {org.owner.email}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {org.company?.phone && <p>{org.company.phone}</p>}
                      {(org.company?.city || org.company?.state) && (
                        <p>{[org.company.city, org.company.state].filter(Boolean).join(', ')}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="badge bg-gray-100 text-gray-700">{PLAN_LABELS[org.plan] ?? org.plan}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`badge ${STATUS_COLORS[org.planStatus] ?? 'bg-gray-100 text-gray-700'}`}>
                        {org.planStatus.replace('_', ' ')}
                      </span>
                      {org.planStatus === 'past_due' && (
                        <p className="mt-1 text-xs text-amber-600">Payment issue</p>
                      )}
                      {org.planStatus === 'trialing' && org.trialEndsAt && (
                        <p className="mt-1 text-xs text-gray-400">ends {formatDate(org.trialEndsAt)}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-gray-600 tabular-nums">
                      {org.counts.proposals} / {org.counts.contracts} / {org.counts.invoices}
                    </td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(org.createdAt)}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {org.owner?.lastLoginAt ? formatDate(org.owner.lastLoginAt) : <span className="text-gray-300">never</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {org.owner && org.isActive && (
                          <button
                            onClick={() => {
                              if (confirm(`View the app as ${org.owner!.name} (${org.name})? This is logged for auditing.`))
                                impersonateMutation.mutate(org.id)
                            }}
                            className="rounded p-1.5 text-gray-400 hover:text-brand-600 hover:bg-brand-50"
                            title="View as customer (support)"
                          ><Eye className="h-4 w-4" /></button>
                        )}
                        {org.owner && (
                          <button
                            onClick={() => {
                              if (!confirm(`Reset password for ${org.owner!.name}?`)) return
                              resetPasswordMutation.mutate(org.owner!.id, {
                                onSuccess: (res) =>
                                  setTempPw({ userName: org.owner!.name, tempPassword: res.data.tempPassword }),
                              })
                            }}
                            className="rounded p-1.5 text-gray-400 hover:text-brand-600 hover:bg-brand-50"
                            title="Reset password (temporary)"
                          ><KeyRound className="h-4 w-4" /></button>
                        )}
                        {org.isActive ? (
                          <button
                            onClick={() => {
                              if (confirm(`Block ${org.name}? All members will be signed out and unable to log in.`))
                                toggleActiveMutation.mutate({ orgId: org.id, isActive: false })
                            }}
                            className="rounded p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50"
                            title="Block / deactivate"
                          ><Ban className="h-4 w-4" /></button>
                        ) : (
                          <button
                            onClick={() => toggleActiveMutation.mutate({ orgId: org.id, isActive: true })}
                            className="rounded p-1.5 text-gray-400 hover:text-green-600 hover:bg-green-50"
                            title="Reactivate"
                          ><CheckCircle2 className="h-4 w-4" /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta && <Pagination page={meta.page} limit={meta.limit} total={meta.total} onPage={setPage} />}
        </div>
      )}

      <TempPasswordModal result={tempPw} onClose={() => setTempPw(null)} />
    </div>
  )
}
