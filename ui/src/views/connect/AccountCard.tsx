import { RefreshCw, TriangleAlert, UserRound, Wallet } from 'lucide-react'
import type { UpstreamAccount } from '../../api/types'
import { Badge, Button, Card } from '../../components/primitives'
import { formatCredits, formatTime, planBadge, quotaPercent, remainingCredits, roleLabel } from './utils'

interface AccountCardProps {
  account: UpstreamAccount | null
  loading: boolean
  error: string
  updatedAt: number | null
  /** 上游资料缺失时用于兜底展示的名称（通常来自登录态用户名） */
  fallbackName?: string
  onRefresh: () => void
  className?: string
}

function SkeletonRow({ width }: { width: string }) {
  return <div className={`h-3 animate-pulse rounded-full bg-slate-200/80 dark:bg-slate-700/60 ${width}`} />
}

export function AccountCard({
  account,
  loading,
  error,
  updatedAt,
  fallbackName,
  onRefresh,
  className = '',
}: AccountCardProps) {
  const profile = account?.profile ?? null
  const quota = account?.quota ?? null
  const name = profile?.nickname || profile?.username || fallbackName || '未获取到账户信息'
  const initial = name.trim().slice(0, 1).toUpperCase() || '?'
  const percent = quotaPercent(quota?.credits_used, quota?.credits_limit)
  const remaining = remainingCredits(quota)
  const identity = [profile?.position, profile?.alias ? `工号 ${profile.alias}` : ''].filter(Boolean).join(' · ')
  const nearlyEmpty = quota != null && percent >= 90
  const plan = quota ? planBadge(quota) : null
  const role = roleLabel(profile?.role)

  return (
    <Card
      className={className}
      title="账户与额度"
      subtitle={updatedAt ? `更新于 ${formatTime(updatedAt)}` : '连接成功后自动同步上游账户'}
      action={
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="刷新账户与额度"
          title="刷新账户与额度"
          className="app-no-drag inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-brand-300"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      }
    >
      {!account && error ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-rose-200 bg-rose-50/50 px-4 py-10 text-center dark:border-rose-900/60 dark:bg-rose-950/20">
          <TriangleAlert className="h-6 w-6 text-rose-500" />
          <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-100">账户信息获取失败</p>
          <p className="muted-text mt-1 max-w-xs break-words">{error}</p>
          <Button variant="secondary" className="mt-4" onClick={onRefresh} loading={loading}>
            <RefreshCw className="h-4 w-4" /> 重新获取
          </Button>
        </div>
      ) : !account ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 shrink-0 animate-pulse rounded-2xl bg-slate-200/80 dark:bg-slate-700/60" />
            <div className="flex-1 space-y-2">
              <SkeletonRow width="w-1/3" />
              <SkeletonRow width="w-1/2" />
            </div>
          </div>
          <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-700/60 dark:bg-slate-800/40">
            <SkeletonRow width="w-1/2" />
            <div className="h-2.5 w-full animate-pulse rounded-full bg-slate-200/80 dark:bg-slate-700/60" />
            <SkeletonRow width="w-2/3" />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-base font-semibold text-white shadow-glow">
              {profile ? initial : <UserRound className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{name}</p>
              <p className="muted-text mt-0.5 truncate">{identity || '企业微信账户'}</p>
            </div>
            {role && <Badge tone="info">{role}</Badge>}
          </div>

          {quota ? (
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-700/60 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
                  <Wallet className="h-4 w-4 text-brand-500" />
                  {quota.plan_name || '默认套餐'}
                </div>
                <Badge tone={plan?.tone ?? 'neutral'}>{plan?.label ?? '状态未知'}</Badge>
              </div>

              <div className="mt-4 flex items-baseline justify-between">
                <span className="text-xs text-slate-500 dark:text-slate-400">积分使用比例</span>
                <span className="font-mono text-xs font-semibold tabular-nums text-brand-600 dark:text-brand-300">
                  {percent.toFixed(1)}%
                </span>
              </div>
              <div
                className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white ring-1 ring-inset ring-slate-200/80 dark:bg-slate-900 dark:ring-slate-700/60"
                role="progressbar"
                aria-label="积分使用比例"
                aria-valuenow={Math.round(percent)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className={`h-full rounded-full bg-gradient-to-r transition-[width] duration-500 ease-out ${
                    nearlyEmpty ? 'from-amber-400 to-amber-600' : 'from-brand-400 to-brand-600'
                  }`}
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {[
                  { label: '总额度', value: formatCredits(quota.credits_limit) },
                  { label: '已用', value: formatCredits(quota.credits_used) },
                  { label: '剩余', value: formatCredits(remaining) },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg bg-white px-3 py-2.5 text-center shadow-sm dark:bg-slate-900/70"
                  >
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
                    <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              {nearlyEmpty && (
                <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  积分即将用尽，剩余 {formatCredits(remaining)}，请及时充值以免中转服务中断。
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-700">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">额度信息暂不可用</p>
              <p className="muted-text mt-1">上游未返回套餐或积分数据，可稍后手动刷新</p>
              <Button variant="ghost" className="mt-3" onClick={onRefresh} loading={loading}>
                <RefreshCw className="h-4 w-4" /> 刷新额度
              </Button>
            </div>
          )}

          {error && (
            <p className="text-xs text-amber-600 dark:text-amber-400">本次刷新失败：{error}，当前展示上一次结果</p>
          )}
        </div>
      )}
    </Card>
  )
}
