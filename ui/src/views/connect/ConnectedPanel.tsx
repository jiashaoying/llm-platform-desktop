import { CheckCircle2, LogOut, QrCode, ShieldCheck } from 'lucide-react'
import type { AdminStatus, UpstreamAccount } from '../../api/types'
import { Badge, Button, Card, Stat } from '../../components/primitives'
import { AccountCard } from './AccountCard'
import { formatTime } from './utils'

interface ConnectedPanelProps {
  status: AdminStatus | null
  account: UpstreamAccount | null
  accountError: string
  accountLoading: boolean
  accountUpdatedAt: number | null
  onRefreshAccount: () => void
  onRebegin: () => void
  onDisconnect: () => void
}

export function ConnectedPanel({
  status,
  account,
  accountError,
  accountLoading,
  accountUpdatedAt,
  onRefreshAccount,
  onRebegin,
  onDisconnect,
}: ConnectedPanelProps) {
  const displayName =
    account?.profile?.nickname || status?.user?.nickname || status?.user?.username || '企业微信授权成功，正在同步用户信息'

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
      <AccountCard
        className="lg:col-span-3"
        account={account}
        loading={accountLoading}
        error={accountError}
        updatedAt={accountUpdatedAt}
        fallbackName={status?.user?.nickname || status?.user?.username}
        onRefresh={onRefreshAccount}
      />

      <div className="space-y-5 lg:col-span-2">
        <Card title="连接详情" subtitle="已通过企业微信授权远端大模型服务">
          <div className="flex items-start gap-3 rounded-xl bg-emerald-50/70 px-4 py-3.5 dark:bg-emerald-950/30">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-emerald-600 shadow-card dark:bg-slate-900">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">上游已连接</p>
              <p className="muted-text mt-0.5 truncate">{displayName}</p>
            </div>
            <Badge tone="success" pulse>
              已授权
            </Badge>
          </div>

          <div className="mt-4 space-y-3">
            <Stat label="访问令牌到期" value={formatTime(status?.access_expires_at ?? null)} />
            <Stat
              label="续期凭证到期"
              value={formatTime(status?.refresh_expires_at ?? null)}
              hint={status?.refresh_expires_is_estimate ? '估算值' : undefined}
            />
            <div className="grid grid-cols-2 gap-3">
              <Stat label="最近刷新" value={formatTime(status?.last_refresh_at ?? null)} />
              <Stat
                label="自动续期"
                value={status?.refreshing ? '刷新中' : status?.status === 'active' ? '已启用' : '等待同步'}
              />
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={onRebegin}>
              <QrCode className="h-4 w-4" /> 重新扫码登录
            </Button>
            <Button variant="danger" onClick={onDisconnect}>
              <LogOut className="h-4 w-4" /> 退出登录
            </Button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 dark:text-slate-500">
            <span>实例 {status?.instance_id ? `${status.instance_id.slice(0, 12)}…` : '—'}</span>
            <span className="h-1 w-1 rounded-full bg-slate-300 dark:bg-slate-600" />
            <span>租户 {status?.tenant_count ?? '—'}</span>
            <span className="h-1 w-1 rounded-full bg-slate-300 dark:bg-slate-600" />
            <span>{status?.version ? `v${status.version}` : '版本未知'}</span>
          </div>
        </Card>

        <div className="flex gap-2 rounded-xl bg-brand-50 px-4 py-3 text-xs leading-6 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          令牌保存在本机用户数据目录，不会出现在任何管理接口响应中；账户与额度信息每次刷新都直接向
          上游平台查询。
        </div>
      </div>
    </div>
  )
}
