import { ExternalLink, RefreshCw, Smartphone } from 'lucide-react'
import { Button } from '../../components/primitives'
import { countdown } from './utils'

interface EmbeddedQrPanelProps {
  remaining: number
  qrDataUrl: string
  onRefreshQr: () => void
  onRefreshStatus: () => void
  onCancel: () => void
  onUsePopup: () => void
}

export function EmbeddedQrPanel({
  remaining,
  qrDataUrl,
  onRefreshQr,
  onRefreshStatus,
  onCancel,
  onUsePopup,
}: EmbeddedQrPanelProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/60">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Smartphone className="h-4 w-4" />
          请使用企业微信扫码并在手机端确认
        </div>
        <span className="font-mono text-sm font-semibold text-brand-600 dark:text-brand-300">{countdown(remaining)}</span>
      </div>

      <div className="flex min-h-[420px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/60 p-6 text-center dark:border-slate-700 dark:bg-slate-800/30">
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-card dark:border-slate-600">
          <img
            src={qrDataUrl}
            alt="企业微信扫码登录二维码"
            className="h-56 w-56 object-contain"
          />
        </div>
        <p className="mt-4 text-sm font-medium text-slate-700 dark:text-slate-200">使用企业微信扫描二维码</p>
        <p className="muted-text mt-1.5 max-w-xs">扫码后请在手机端确认登录授权；二维码过期可点击刷新。</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={onRefreshQr}>
            <RefreshCw className="h-4 w-4" /> 刷新二维码
          </Button>
          <Button variant="ghost" onClick={onRefreshStatus}>
            <RefreshCw className="h-4 w-4" /> 我已扫码，刷新状态
          </Button>
        </div>
        <Button variant="ghost" onClick={onCancel}>取消扫码</Button>
      </div>

      <div className="flex justify-center border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button variant="secondary" onClick={onUsePopup}>
          <ExternalLink className="h-4 w-4" /> 新窗口登录
        </Button>
      </div>
    </div>
  )
}
