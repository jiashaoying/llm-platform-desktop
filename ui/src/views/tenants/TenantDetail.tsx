import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Ban,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { adminApi, ApiError } from '../../api/client'
import type { Tenant, TenantDetail as TenantDetailData } from '../../api/types'
import { CopyButton } from '../../components/CopyButton'
import { Drawer } from '../../components/Drawer'
import { Badge, Button, Card, Stat } from '../../components/primitives'
import { useToast } from '../../components/Toast'
import { usePolling } from '../../hooks/usePolling'
import { TenantActivityCard } from './TenantActivityCard'
import { TenantModelCard, TenantTokenCard } from './TenantUsageCards'
import { errorRateTextClass, errorRateTone, formatDuration, formatNumber, formatPercent, formatTime, maskKey } from './utils'

interface TenantDetailProps {
  tenantId: string
  fallback: Tenant | null
  /** 外部操作（编辑/轮换/启停）成功后递增，触发一次立即刷新 */
  refreshSignal?: number
  onClose: () => void
  onEdit: (tenant: Tenant) => void
  onRotate: (tenant: Tenant) => void
  onDelete: (tenant: Tenant) => void
  onToggleEnabled: (tenant: Tenant) => void
  onSynced: (tenant: Tenant) => void
}

function Skeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-[68px] animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/60" />
        ))}
      </div>
      <div className="h-56 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800/60" />
      <div className="h-40 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800/60" />
    </div>
  )
}

export function TenantDetail({
  tenantId,
  fallback,
  refreshSignal = 0,
  onClose,
  onEdit,
  onRotate,
  onDelete,
  onToggleEnabled,
  onSynced,
}: TenantDetailProps) {
  const [detail, setDetail] = useState<TenantDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const { toast } = useToast()

  const load = useCallback(async () => {
    const data = await adminApi.tenantDetail(tenantId).catch((err) => {
      console.error('读取租户详情失败：', err)
      if (err instanceof ApiError && err.status === 404) {
        toast('该租户已不存在', 'error')
        onClose()
        return null
      }
      setError(err instanceof Error ? err.message : '读取租户详情失败')
      return null
    })
    if (data) {
      setDetail(data)
      setError('')
      onSynced(data.tenant)
    }
    setLoading(false)
  }, [tenantId, onClose, onSynced, toast])

  usePolling(load, 10000, true)

  const signalRef = useRef(refreshSignal)
  useEffect(() => {
    if (signalRef.current === refreshSignal) return
    signalRef.current = refreshSignal
    void load()
  }, [refreshSignal, load])

  const tenant = detail?.tenant ?? fallback
  const stats = detail?.stats ?? null
  const name = tenant?.name || '未命名租户'

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {name}
          {tenant && <Badge tone={tenant.enabled ? 'success' : 'neutral'}>{tenant.enabled ? '启用' : '已禁用'}</Badge>}
        </span>
      }
      subtitle={`${tenant?.note || '无备注'} · 创建于 ${formatTime(tenant?.created_at ?? null, '—')}`}
      toolbar={
        tenant && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => onEdit(tenant)}>
              <Pencil className="h-4 w-4" /> 编辑
            </Button>
            <Button variant="secondary" onClick={() => onRotate(tenant)}>
              <RefreshCw className="h-4 w-4" /> 轮换 Key
            </Button>
            <Button variant="secondary" onClick={() => onToggleEnabled(tenant)}>
              <Ban className="h-4 w-4" /> {tenant.enabled ? '禁用' : '启用'}
            </Button>
            <Button variant="danger" onClick={() => onDelete(tenant)}>
              <Trash2 className="h-4 w-4" /> 删除
            </Button>
          </div>
        )
      }
    >
      {!detail && loading ? (
        <Skeleton />
      ) : !detail ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 px-4 py-12 text-center dark:border-slate-700">
          <TriangleAlert className="h-6 w-6 text-amber-500" />
          <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-100">无法加载租户详情</p>
          <p className="muted-text mt-1 max-w-xs break-words">{error || '请稍后重试'}</p>
          <Button variant="secondary" className="mt-4" onClick={() => void load()} loading={loading}>
            <RefreshCw className="h-4 w-4" /> 重新加载
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="窗口内请求" value={formatNumber(stats?.requests ?? 0)} />
            <Stat label="错误请求" value={formatNumber(stats?.errors ?? 0)} />
            <Stat
              label="错误率"
              value={
                <span className={errorRateTextClass[errorRateTone(stats?.error_rate ?? 0)]}>
                  {formatPercent(stats?.error_rate ?? 0)}
                </span>
              }
            />
            <Stat label="平均耗时" value={formatDuration(stats?.avg_duration_ms ?? 0)} />
          </div>
          <p className="text-xs leading-5 text-slate-400 dark:text-slate-500">
            统计基于最近 {formatNumber(stats?.window ?? 0)} 条请求日志（内存最多保留 500 条），服务重启后清零。
          </p>

          <TenantActivityCard entries={stats?.recent ?? []} />
          <TenantTokenCard tokens={stats?.tokens ?? { input: 0, output: 0, total: 0 }} protocols={stats?.protocols ?? { openai: 0, anthropic: 0 }} />
          <TenantModelCard models={stats?.models ?? []} requests={stats?.requests ?? 0} />

          <Card title="基础信息" subtitle="Key 仅保存在本机，可随时轮换">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-slate-50/80 px-4 py-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">租户 ID</p>
                <p className="mt-1 truncate font-mono text-xs text-slate-700 dark:text-slate-200">{tenant?.id ?? '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50/80 px-4 py-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">Key 前缀</p>
                <p className="mt-1 font-mono text-xs text-slate-700 dark:text-slate-200">{tenant?.key_prefix ?? '—'}…</p>
              </div>
              <div className="rounded-xl bg-slate-50/80 px-4 py-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">最近使用</p>
                <p className="mt-1 text-xs text-slate-700 dark:text-slate-200">{formatTime(tenant?.last_used_at ?? null)}</p>
              </div>
              <div className="rounded-xl bg-slate-50/80 px-4 py-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">累计调用（持久保存）</p>
                <p className="mt-1 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">{formatNumber(tenant?.request_count ?? 0)} 次</p>
              </div>
            </div>

            <div className="mt-4">
              <p className="mb-1.5 text-xs text-slate-500 dark:text-slate-400">完整 API Key</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-50 px-2.5 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <KeyRound className="mr-1.5 inline h-3.5 w-3.5 text-brand-500" />
                  {keyVisible ? tenant?.key : maskKey(tenant?.key ?? '')}
                </code>
                <button
                  type="button"
                  aria-label={keyVisible ? '隐藏 Key' : '显示 Key'}
                  onClick={() => setKeyVisible((value) => !value)}
                  className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-700"
                >
                  {keyVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
                {tenant?.key && <CopyButton value={tenant.key} label="复制 Key" />}
              </div>
            </div>
          </Card>
        </div>
      )}
    </Drawer>
  )
}
