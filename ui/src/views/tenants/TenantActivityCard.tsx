import { TerminalSquare } from 'lucide-react'
import type { LogEntry } from '../../api/types'
import { Badge, Card, EmptyState } from '../../components/primitives'
import { isClientCancelled, logStatusLabel, logStatusTone } from '../../utils/logs'
import { formatDuration, formatNumber, formatTime } from './utils'

export function TenantActivityCard({ entries }: { entries: LogEntry[] }) {
  return (
    <Card title="最近调用记录" subtitle="该租户最新的中转请求，倒序排列">
      <div className="mb-3 flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500">
        <TerminalSquare className="h-3.5 w-3.5" />
        共 {formatNumber(entries.length)} 条
      </div>
      {entries.length === 0 ? (
        <EmptyState title="暂无调用记录" detail="客户端使用该租户 Key 调用 /v1 接口后，这里会实时出现记录" />
      ) : (
        <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto pr-1 dark:divide-slate-800">
          {entries.map((entry) => (
            <div key={entry.seq} className="py-3 text-xs transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono tabular-nums text-slate-400">{formatTime(entry.at, '—')}</span>
                <Badge tone={entry.protocol === 'anthropic' ? 'info' : 'neutral'}>{entry.protocol || 'unknown'}</Badge>
                <Badge tone={logStatusTone(entry.status)}>{logStatusLabel(entry.status)}</Badge>
                <span className="ml-auto shrink-0 font-mono tabular-nums text-slate-400">{formatDuration(entry.duration_ms)}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                <code className="truncate">{entry.endpoint}</code>
                <span>模型 {entry.model || '—'}</span>
                {entry.usage && (
                  <span className="font-mono tabular-nums">
                    Token {formatNumber(entry.usage.input ?? 0)} / {formatNumber(entry.usage.output ?? 0)}
                  </span>
                )}
                {entry.stream && <Badge>流式</Badge>}
                {entry.model_fallback && <Badge tone="warning">模型兜底</Badge>}
              </div>
              {entry.error && (
                <p className={`mt-1 line-clamp-2 ${isClientCancelled(entry.status) ? 'text-slate-400 dark:text-slate-500' : 'text-rose-500'}`}>
                  {entry.error}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
