import { ExternalLink, MonitorSmartphone, RefreshCw, Smartphone } from 'lucide-react'
import type { AuthBegin } from '../../api/types'
import { CopyButton } from '../../components/CopyButton'
import { Button } from '../../components/primitives'
import { countdown } from './utils'

interface ScanWaitingPanelProps {
  attempt: AuthBegin
  remaining: number
  onRefresh: () => void
  onCancel: () => void
  onReopenPopup: () => void
}

export function ScanWaitingPanel({
  attempt,
  remaining,
  onRefresh,
  onCancel,
  onReopenPopup,
}: ScanWaitingPanelProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/60">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Smartphone className="h-4 w-4" />
          请使用企业微信扫码并在手机端确认
        </div>
        <span className="font-mono text-sm font-semibold text-brand-600 dark:text-brand-300">{countdown(remaining)}</span>
      </div>

      <div className="flex min-h-[420px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/60 text-center dark:border-slate-700 dark:bg-slate-800/30">
        <MonitorSmartphone className="mb-3 h-8 w-8 text-brand-500" />
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">扫码页已在新窗口打开</p>
        <p className="muted-text mt-2 max-w-xs">
          请在弹出的窗口中用企业微信扫码并确认登录；若窗口未出现，请允许弹窗后重新打开
        </p>
        <Button variant="secondary" className="mt-4" onClick={onReopenPopup}>
          <ExternalLink className="h-4 w-4" /> 重新打开扫码窗口
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CopyButton value={attempt.auth_url} label="复制扫码链接" />
          <Button variant="ghost" onClick={onRefresh}>
            <RefreshCw className="h-4 w-4" /> 我已扫码，刷新状态
          </Button>
        </div>
        <Button variant="ghost" onClick={onCancel}>取消扫码</Button>
      </div>
    </div>
  )
}
