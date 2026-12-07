import { useCallback, useEffect, useRef, useState } from 'react'
import { Boxes, CircleDot, RefreshCw, Search, TerminalSquare, Trash2 } from 'lucide-react'
import { adminApi } from '../api/client'
import type { LogEntry, Model } from '../api/types'
import { Badge, Button, EmptyState, Stat } from '../components/primitives'
import { usePolling } from '../hooks/usePolling'
import { isClientCancelled, isFailedStatus, logStatusLabel, logStatusTone } from '../utils/logs'
import type { ViewId } from '../App'

export function ModelsLogs({ authenticated, onGo }: { authenticated: boolean; onGo: (view: ViewId) => void }) {
  const [models, setModels] = useState<Model[]>([])
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [filter, setFilter] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [clearing, setClearing] = useState(false)
  const seqRef = useRef(0)

  const loadModels = useCallback(async () => {
    const page = await adminApi.models().catch((error) => {
      console.error('读取模型列表失败：', error)
      return null
    })
    if (page) setModels(page.models)
  }, [])

  const loadLogs = useCallback(async () => {
    const page = await adminApi.logs(seqRef.current).catch((error) => {
      console.error('读取请求日志失败：', error)
      return null
    })
    if (!page) return
    // 清空后游标会前移，忽略清空前发出的过期请求，避免旧日志重新出现
    if (page.next_seq < seqRef.current) return
    seqRef.current = page.next_seq
    if (page.entries.length) {
      // 服务端按 seq 升序返回，这里反转为最新在前，再拼到列表顶部
      setEntries((current) => [...page.entries.slice().reverse(), ...current].slice(0, 200))
    }
  }, [])

  const clearLogs = useCallback(async () => {
    setClearing(true)
    try {
      const result = await adminApi.clearLogs()
      seqRef.current = result.next_seq
      setEntries([])
    } catch (error) {
      console.error('清空请求日志失败：', error)
    } finally {
      setClearing(false)
    }
  }, [])

  useEffect(() => {
    if (authenticated) void loadModels()
  }, [authenticated, loadModels])

  usePolling(loadLogs, 3000, authenticated && autoRefresh)

  if (!authenticated) {
    return (
      <div className="space-y-6">
        <h1 className="title-text">模型与日志</h1>
        <EmptyState title="需要先连接上游平台" detail="完成企业微信扫码后即可查看可用模型与实时请求日志" />
        <Button onClick={() => onGo('connect')}>前往扫码登录</Button>
      </div>
    )
  }

  const visible = entries.filter((entry) =>
    entry.tenant.includes(filter) || entry.model.includes(filter) || entry.endpoint.includes(filter))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="title-text">模型与日志</h1>
          <p className="muted-text mt-1.5">上游可用模型与最近中转请求，日志每 3 秒增量刷新</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void loadModels()}><RefreshCw className="h-4 w-4" /> 刷新模型</Button>
          <Button variant={autoRefresh ? 'primary' : 'secondary'} onClick={() => setAutoRefresh((value) => !value)}>
            <CircleDot className="h-4 w-4" /> {autoRefresh ? '实时刷新中' : '已暂停刷新'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Stat label="可用模型" value={models.length} />
        <Stat label="已记录请求" value={entries.length} />
        <Stat label="错误请求" value={entries.filter((entry) => isFailedStatus(entry.status)).length} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <section className="panel p-5 lg:col-span-2">
          <h2 className="subtitle-text">上游模型</h2>
          <p className="muted-text mt-1">来自上游 /models 接口，每 5 分钟同步一次</p>
          <div className="mt-4 max-h-[540px] space-y-2 overflow-y-auto pr-1">
            {models.length === 0
              ? <EmptyState title="暂无模型" detail="上游连接成功后会自动加载模型列表" />
              : models.map((model) => (
                <div key={model.id} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
                  <Boxes className="h-4 w-4 shrink-0 text-brand-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{model.name || model.id}</p>
                    <p className="truncate text-xs text-slate-400">{model.id}</p>
                  </div>
                  {model.provider && <Badge>{model.provider}</Badge>}
                </div>
              ))}
          </div>
        </section>

        <section className="panel overflow-hidden lg:col-span-3">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
            <TerminalSquare className="h-4 w-4 shrink-0 text-brand-500" />
            <h2 className="subtitle-text">请求日志</h2>
            <span className="text-xs text-slate-400">最近 {visible.length} 条</span>
            <div className="ml-auto flex items-center gap-2">
              <div className="relative w-48">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="过滤租户 / 模型 / 端点"
                  className="field-input py-1.5 pl-8 text-xs"
                />
              </div>
              <Button
                variant="secondary"
                className="shrink-0 px-3 py-1.5 text-xs"
                loading={clearing}
                onClick={() => void clearLogs()}
              >
                <Trash2 className="h-3.5 w-3.5" /> 清空视图
              </Button>
            </div>
          </div>
          {visible.length === 0
            ? <div className="p-5"><EmptyState title="暂无请求日志" detail="客户端调用 /v1 接口后，这里会实时显示请求详情" /></div>
            : <div className="max-h-[576px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {visible.map((entry) => (
                <div key={entry.seq} className="px-4 py-3 text-xs transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">{new Date(entry.at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                    <Badge tone={entry.protocol === 'anthropic' ? 'info' : 'neutral'}>{entry.protocol}</Badge>
                    <Badge tone={logStatusTone(entry.status)}>{logStatusLabel(entry.status)}</Badge>
                    <span className="truncate font-medium text-slate-700 dark:text-slate-200">{entry.tenant}</span>
                    <span className="ml-auto shrink-0 text-slate-400">{entry.duration_ms}ms</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                    <code className="truncate">{entry.endpoint}</code>
                    <span>模型 {entry.model || '—'}</span>
                    {entry.usage && <span>Token {entry.usage.input ?? '?'} / {entry.usage.output ?? '?'}</span>}
                    {entry.stream && <Badge>流式</Badge>}
                    {entry.model_fallback && <Badge tone="warning">模型兜底</Badge>}
                  </div>
                  {entry.error && (
                    <p className={`mt-1 truncate ${isClientCancelled(entry.status) ? 'text-slate-400 dark:text-slate-500' : 'text-rose-500'}`}>
                      {entry.error}
                    </p>
                  )}
                </div>
              ))}
            </div>}
        </section>
      </div>
    </div>
  )
}
