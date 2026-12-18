import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Clock3,
  Globe2,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { adminApi, ApiError } from '../api/client'
import type { AdminStatus, LogEntry } from '../api/types'
import { CopyButton } from '../components/CopyButton'
import { ConfirmDialog } from '../components/Modal'
import { logStatusLabel, logStatusTone } from '../utils/logs'
import { Badge, Button, Card, EmptyState, Stat } from '../components/primitives'
import { useToast } from '../components/Toast'
import { Uptime } from '../components/Uptime'
import type { ViewId } from '../App'

function formatTime(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

export function Dashboard({
  status,
  configured,
  onGo,
  onRefresh,
}: {
  status: AdminStatus | null
  configured: boolean
  onGo: (view: ViewId) => void
  onRefresh: () => Promise<void>
}) {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [renewing, setRenewing] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [confirmingLogout, setConfirmingLogout] = useState(false)
  const { toast } = useToast()

  useEffect(() => {
    adminApi.logs(0)
      .then((page) => setLogs(page.entries.slice(-4).reverse()))
      .catch((error) => {
        if (!(error instanceof ApiError && error.status === 401)) console.error('读取最近请求失败：', error)
      })
  }, [status?.started_at])

  const connected = status?.status === 'active'
  const needsLogin = configured && !connected
  // 兼容旧版本落盘的 { at, message } 结构，避免把对象直接交给 React 渲染导致白屏
  const rawRefreshError: unknown = status?.last_refresh_error
  const refreshError = typeof rawRefreshError === 'string'
    ? rawRefreshError
    : rawRefreshError && typeof rawRefreshError === 'object' && 'message' in rawRefreshError
      ? String((rawRefreshError as { message?: unknown }).message || '')
      : ''

  const renew = (): void => {
    setRenewing(true)
    adminApi.renew()
      .then(() => {
        toast('上游令牌已续期')
        void onRefresh()
      })
      .catch((error) => toast(error instanceof Error ? error.message : '续期失败', 'error'))
      .finally(() => setRenewing(false))
  }

  const logout = (): void => {
    setLoggingOut(true)
    adminApi.disconnect()
      .then(() => {
        setConfirmingLogout(false)
        toast('已退出登录，本地令牌已清除')
        void onRefresh()
      })
      .catch((error) => {
        console.error(error)
        toast(error instanceof Error ? error.message : '退出登录失败', 'error')
      })
      .finally(() => setLoggingOut(false))
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="title-text">服务概览</h1>
          <p className="muted-text mt-1.5">本地中转服务运行状况与上游大模型连接状态</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={() => renew()}>
            <RefreshCw className="h-4 w-4" /> 立即续期
          </Button>
          {connected && (
            <Button variant="danger" onClick={() => setConfirmingLogout(true)} disabled={loggingOut}>
              <LogOut className="h-4 w-4" /> 退出登录
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="subtitle-text">上游连接</h2>
                <p className="muted-text mt-0.5">{configured ? '企业微信扫码认证 · 令牌自动续期' : '尚未配置上游平台地址'}</p>
              </div>
            </div>
            <Badge tone={connected ? 'success' : needsLogin ? 'warning' : 'neutral'} pulse={connected}>
              {connected ? '已连接' : needsLogin ? '待扫码' : '未配置'}
            </Badge>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="登录用户" value={status?.user?.username || '—'} />
            <Stat label="访问令牌到期" value={formatTime(status?.access_expires_at ?? null)} />
            <Stat label="续期凭证到期" value={formatTime(status?.refresh_expires_at ?? null)} hint={status?.refresh_expires_is_estimate ? '估算值' : undefined} />
            <Stat label="最近刷新" value={formatTime(status?.last_refresh_at ?? null)} />
          </div>

          {refreshError && (
            <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
              最近一次续期失败：{refreshError}
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            {needsLogin
              ? <Button onClick={() => onGo('connect')}>前往扫码登录 <ArrowRight className="h-4 w-4" /></Button>
              : <Button variant="secondary" onClick={renew} loading={renewing}>手动续期</Button>}
            <Button variant="ghost" onClick={() => onGo('tenants')}>管理租户</Button>
          </div>
        </Card>

        <Card title="运行指标" subtitle="当前进程与租户概况">
          <div className="space-y-3">
            <Stat label="运行时长" value={<Uptime startedAt={status?.started_at} />} hint={status ? `启动于 ${formatTime(status.started_at)}` : undefined} />
            <div className="grid grid-cols-2 gap-3">
              <Stat label="租户数量" value={status?.tenant_count ?? '—'} />
              <Stat label="服务版本" value={`v${status?.version || '—'}`} />
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Server className="h-4 w-4" /> OpenAI / Anthropic 双协议接口已就绪
            </div>
          </div>
        </Card>
      </div>

      <Card title="访问地址" subtitle="局域网客户端可直接使用下列地址接入中转服务">
        <div className="space-y-2">
          {(status ? [window.location.origin, ...(status.lan_urls || [])] : ['服务尚未就绪']).map((url) => (
            <div key={url} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/50">
              <Globe2 className="h-4 w-4 shrink-0 text-brand-500" />
              <code className="min-w-0 flex-1 truncate text-xs text-slate-700 dark:text-slate-200">{url}</code>
              {url.startsWith('http') && <CopyButton value={url} label="复制地址" />}
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
          <KeyRound className="h-3.5 w-3.5" />
          <span>客户端 Key 在「租户管理」中创建，接口路径为 /v1/chat/completions 与 /v1/messages</span>
        </div>
      </Card>

      <Card title="最近请求" subtitle="内存中保留最近 500 条中转记录">
        {logs.length === 0
          ? <EmptyState title="暂无请求记录" detail="当客户端调用 /v1 接口后，这里会显示最近的中转请求" />
          : <div className="space-y-2">
            {logs.map((log) => (
              <div key={log.seq} className="flex items-center gap-3 rounded-xl px-3 py-2 text-xs transition hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <Clock3 className="h-3.5 w-3.5 text-slate-400" />
                <span className="w-20 shrink-0 text-slate-400">{new Date(log.at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                <span className="w-24 shrink-0 truncate font-medium text-slate-700 dark:text-slate-200">{log.tenant}</span>
                <code className="min-w-0 flex-1 truncate text-slate-500">{log.endpoint}</code>
                <Badge tone={logStatusTone(log.status)}>{logStatusLabel(log.status)}</Badge>
                <span className="w-16 text-right text-slate-400">{log.duration_ms}ms</span>
              </div>
            ))}
          </div>}
        <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
          <Users className="h-3.5 w-3.5" />
          详细日志请前往「模型与日志」查看
        </div>
      </Card>

      <ConfirmDialog
        open={confirmingLogout}
        title="退出登录"
        detail="将清除本机保存的上游令牌并停止自动续期，正在使用中转服务的客户端会立即失去上游访问能力。管理后台保持登录，随时可重新扫码恢复上游。"
        onCancel={() => setConfirmingLogout(false)}
        onConfirm={logout}
        loading={loggingOut}
      />
    </div>
  )
}
