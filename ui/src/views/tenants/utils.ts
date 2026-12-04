import type { Tenant } from '../../api/types'

export function maskKey(key: string): string {
  return key.length > 16 ? `${key.slice(0, 10)}${'•'.repeat(14)}${key.slice(-4)}` : key
}

export function formatTime(value: number | null | undefined, fallback = '从未使用'): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : fallback
}

export function formatClock(value: number): string {
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
}

export function formatNumber(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return value.toLocaleString('zh-CN')
}

export function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '—'
  return `${(ratio * 100).toFixed(digits)}%`
}

export type TenantStatusFilter = 'all' | 'enabled' | 'disabled'
export type TenantSortKey = 'last_used' | 'requests' | 'created'

export const statusFilters: { value: TenantStatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '启用' },
  { value: 'disabled', label: '已禁用' },
]

export const sortOptions: { value: TenantSortKey; label: string }[] = [
  { value: 'last_used', label: '最近使用' },
  { value: 'requests', label: '调用次数' },
  { value: 'created', label: '创建时间' },
]

export function filterTenants(
  tenants: Tenant[],
  { search, status, sort }: { search: string; status: TenantStatusFilter; sort: TenantSortKey },
): Tenant[] {
  const keyword = search.trim().toLowerCase()
  const matched = tenants.filter((tenant) => {
    if (status === 'enabled' && !tenant.enabled) return false
    if (status === 'disabled' && tenant.enabled) return false
    if (!keyword) return true
    return (
      tenant.name.toLowerCase().includes(keyword) ||
      tenant.note.toLowerCase().includes(keyword) ||
      tenant.key_prefix.toLowerCase().includes(keyword) ||
      tenant.id.toLowerCase().includes(keyword)
    )
  })

  const sorted = [...matched]
  sorted.sort((a, b) => {
    if (sort === 'requests') return b.request_count - a.request_count
    if (sort === 'created') return b.created_at - a.created_at
    return (b.last_used_at ?? 0) - (a.last_used_at ?? 0)
  })
  return sorted
}

/** 错误率着色：0 绿、<5% 琥珀、≥5% 红 */
export function errorRateTone(ratio: number): 'success' | 'warning' | 'danger' {
  if (!Number.isFinite(ratio) || ratio <= 0) return 'success'
  if (ratio < 0.05) return 'warning'
  return 'danger'
}

export const errorRateTextClass: Record<'success' | 'warning' | 'danger', string> = {
  success: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-rose-600 dark:text-rose-400',
}
