import type { UpstreamQuota } from '../../api/types'

export function formatTime(value: number | null | undefined): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

export function countdown(ms: number): string {
  if (ms <= 0) return '00:00'
  const total = Math.floor(ms / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function formatCredits(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/**
 * 剩余积分遇到负数（超额使用）时按 0 展示，缺失时返回 null 以便调用方降级。
 */
export function remainingCredits(quota: UpstreamQuota | null): number | null {
  const value = quota?.credits_remaining
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, value)
}

/**
 * 已用比例，钳制在 0–100；总额度为 0 或缺失时返回 0，避免出现 NaN。
 */
export function quotaPercent(used: number | undefined, limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return 0
  const safeUsed = typeof used === 'number' && Number.isFinite(used) ? used : 0
  const percent = (safeUsed / limit) * 100
  return Math.min(100, Math.max(0, percent))
}

const subscriptionLabels: Record<string, string> = {
  free: '免费版',
  active: '已生效',
  trialing: '试用中',
  past_due: '待续费',
  canceled: '已取消',
  expired: '已过期',
}

export function subscriptionLabel(status: string | undefined): string {
  if (!status) return '状态未知'
  return subscriptionLabels[status] ?? status
}

export interface BadgeSpec {
  label: string
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
}

const statusTones: Record<string, BadgeSpec['tone']> = {
  free: 'neutral',
  active: 'success',
  trialing: 'success',
  past_due: 'warning',
  canceled: 'danger',
  expired: 'danger',
}

/**
 * 套餐徽标：优先按 has_paid_credits 判定——上游在已购买积分的账号上仍返回
 * subscription_status=free、plan_name=Free，只看订阅状态会误标为「免费版」。
 * 字段缺失（旧版上游）时回退到 subscription_status 映射。
 */
export function planBadge(quota: Pick<UpstreamQuota, 'has_paid_credits' | 'subscription_status'>): BadgeSpec {
  if (quota.has_paid_credits === true) return { label: '已购积分', tone: 'success' }
  const status = quota.subscription_status
  if (!status) return { label: '状态未知', tone: 'neutral' }
  return { label: subscriptionLabel(status), tone: statusTones[status] ?? 'info' }
}

const roleLabels: Record<string, string> = {
  user: '普通用户',
  admin: '管理员',
  owner: '所有者',
  superadmin: '超级管理员',
  super_admin: '超级管理员',
}

export function roleLabel(role: string | undefined): string {
  if (!role) return ''
  return roleLabels[role] ?? role
}
