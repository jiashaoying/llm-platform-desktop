import { Boxes, Coins } from 'lucide-react'
import type { TenantModelUsage, TenantTokens, TenantProtocolUsage } from '../../api/types'
import { Badge, Card } from '../../components/primitives'
import { formatNumber, formatPercent } from './utils'

export function TenantTokenCard({ tokens, protocols }: { tokens: TenantTokens; protocols: TenantProtocolUsage }) {
  const total = tokens.total > 0 ? tokens.total : 0
  const inputShare = total > 0 ? tokens.input / total : 0
  const outputShare = total > 0 ? tokens.output / total : 0

  return (
    <Card title="Token 用量" subtitle="统计窗口内累计消耗">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: '输入', value: tokens.input },
          { label: '输出', value: tokens.output },
          { label: '合计', value: tokens.total },
        ].map((item) => (
          <div key={item.label} className="rounded-xl bg-slate-50/80 px-3 py-2.5 dark:bg-slate-800/60">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
            <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatNumber(item.value)}
            </p>
          </div>
        ))}
      </div>

      {total > 0 ? (
        <>
          <div
            className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
            role="progressbar"
            aria-label="输入与输出 Token 构成"
            aria-valuenow={Math.round(inputShare * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full bg-gradient-to-r from-brand-500 to-brand-600" style={{ width: `${inputShare * 100}%` }} />
            <div className="h-full bg-brand-200 dark:bg-brand-400/70" style={{ width: `${outputShare * 100}%` }} />
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400 dark:text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-brand-500" /> 输入 {formatPercent(inputShare)}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-brand-200 dark:bg-brand-400/70" /> 输出 {formatPercent(outputShare)}
            </span>
          </div>
        </>
      ) : (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
          <Coins className="h-3.5 w-3.5" /> 窗口内暂无 Token 统计，客户端返回 usage 后自动汇总
        </p>
      )}

      <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <span>协议分布</span>
        <Badge tone="info">OpenAI {formatNumber(protocols.openai)}</Badge>
        <Badge tone="neutral">Anthropic {formatNumber(protocols.anthropic)}</Badge>
      </div>
    </Card>
  )
}

export function TenantModelCard({ models, requests }: { models: TenantModelUsage[]; requests: number }) {
  const peak = models.reduce((max, item) => Math.max(max, item.count), 0)

  return (
    <Card title="常用模型" subtitle="按调用次数排序，最多 5 个">
      {models.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-slate-400">
          <Boxes className="h-3.5 w-3.5" /> 窗口内还没有模型调用记录
        </p>
      ) : (
        <div className="space-y-3">
          {models.map((model) => {
            const share = requests > 0 ? model.count / requests : 0
            return (
              <div key={model.id}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate font-mono text-xs font-medium text-slate-700 dark:text-slate-200">{model.id}</p>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-400">
                    {formatNumber(model.count)} · {formatPercent(share, 0)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-600"
                    style={{ width: `${peak > 0 ? (model.count / peak) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
