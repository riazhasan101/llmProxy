import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/page-header'
import { Users, Search, Check, AlertTriangle, Shield, ShieldOff } from 'lucide-react'

interface UserData {
  id: number
  email: string
  role: string
  rpm_limit: number
  rpd_limit: number
  monthly_token_budget: number
  tokens_used_today: number
  tokens_used_month: number
  disabled: number
  created_at: string
}

export default function UsersPage() {
  const [isAdmin, setIsAdmin] = useState(false)
  const [search, setSearch] = useState('')
  const [editingUser, setEditingUser] = useState<number | null>(null)
  const [editValues, setEditValues] = useState<{ rpm_limit: number; rpd_limit: number; monthly_token_budget: number }>({ rpm_limit: 60, rpd_limit: 1000, monthly_token_budget: 1000000 })

  const { data: userInfo } = useQuery<{ user: { email: string; role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: usersData, refetch: refetchUsers } = useQuery<{ users: UserData[] }>({
    queryKey: ['admin/users'],
    queryFn: () => apiFetch('/api/user-keys/users'),
    enabled: isAdmin,
  })

  useEffect(() => {
    if (userInfo?.user) {
      setIsAdmin(userInfo.user.role === 'admin')
    }
  }, [userInfo])

  async function toggleUserDisabled(userId: number, current: number) {
    await apiFetch(`/api/user-keys/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabled: current ? 0 : 1 }),
    })
    refetchUsers()
  }

  async function updateUserLimits(userId: number) {
    await apiFetch(`/api/user-keys/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(editValues),
    })
    setEditingUser(null)
    refetchUsers()
  }

  function startEditing(user: UserData) {
    setEditingUser(user.id)
    setEditValues({
      rpm_limit: user.rpm_limit,
      rpd_limit: user.rpd_limit,
      monthly_token_budget: user.monthly_token_budget,
    })
  }

  const filteredUsers = (usersData?.users ?? []).filter(u =>
    u.email.toLowerCase().includes(search.toLowerCase())
  )

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <AlertTriangle className="size-8 mx-auto mb-3 text-destructive" />
          <p className="text-sm font-medium">Access denied</p>
          <p className="text-xs text-muted-foreground mt-1">Admin privileges required.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      <PageHeader
        title="Users Panel"
        description="Manage registered users, limits, and access."
      />

      <div className="mb-4 relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          placeholder="Search users by email..."
          className="pl-9"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="space-y-3">
        {filteredUsers.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No users found.</p>
        ) : (
          filteredUsers.map(u => (
            <div key={u.id} className={`rounded-3xl border bg-card p-5 ${u.disabled ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="size-9 rounded-full bg-muted flex items-center justify-center">
                    <Users className="size-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{u.email}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${u.role === 'admin' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' : 'bg-muted text-muted-foreground'}`}>
                        {u.role === 'admin' ? <Shield className="size-3 inline mr-0.5" /> : null}{u.role}
                      </span>
                      {u.disabled ? (
                        <span className="text-[11px] text-destructive">Disabled</span>
                      ) : (
                        <span className="text-[11px] text-green-600">Active</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant={u.disabled ? 'default' : 'outline'} onClick={() => toggleUserDisabled(u.id, u.disabled)}>
                    {u.disabled ? <><ShieldOff className="size-3.5 mr-1" /> Enable</> : <><Shield className="size-3.5 mr-1" /> Disable</>}
                  </Button>
                  {editingUser === u.id ? (
                    <Button size="sm" variant="default" onClick={() => updateUserLimits(u.id)}>
                      <Check className="size-3.5 mr-1" /> Save
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => startEditing(u)}>
                      Edit limits
                    </Button>
                  )}
                </div>
              </div>

              {editingUser === u.id ? (
                <div className="grid grid-cols-3 gap-3 mb-3">
                  <div>
                    <label className="text-[11px] text-muted-foreground">RPM</label>
                    <Input type="number" className="h-8 text-sm mt-1" value={editValues.rpm_limit} onChange={e => setEditValues(v => ({ ...v, rpm_limit: parseInt(e.target.value) || 0 }))} />
                  </div>
                  <div>
                    <label className="text-[11px] text-muted-foreground">RPD</label>
                    <Input type="number" className="h-8 text-sm mt-1" value={editValues.rpd_limit} onChange={e => setEditValues(v => ({ ...v, rpd_limit: parseInt(e.target.value) || 0 }))} />
                  </div>
                  <div>
                    <label className="text-[11px] text-muted-foreground">Monthly budget</label>
                    <Input type="number" className="h-8 text-sm mt-1" value={editValues.monthly_token_budget} onChange={e => setEditValues(v => ({ ...v, monthly_token_budget: parseInt(e.target.value) || 0 }))} />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3 text-center mb-3">
                  <div className="rounded-xl bg-muted/50 px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Today</p>
                    <p className="text-sm font-medium tabular-nums">{u.tokens_used_today} tok</p>
                  </div>
                  <div className="rounded-xl bg-muted/50 px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Month</p>
                    <p className="text-sm font-medium tabular-nums">{u.tokens_used_month} tok</p>
                  </div>
                  <div className="rounded-xl bg-muted/50 px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Budget</p>
                    <p className="text-sm font-medium tabular-nums">{u.monthly_token_budget.toLocaleString()}</p>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>RPM: {u.rpm_limit}</span>
                <span>RPD: {u.rpd_limit}</span>
                <span className="ml-auto">Created: {u.created_at?.slice(0, 10)}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}