import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  LockKeyhole,
  QrCode,
  TriangleAlert,
} from 'lucide-react'
import { adminApi } from '../api/client'
import type { AdminStatus, AuthBegin, UpstreamAccount } from '../api/types'
import { ConfirmDialog } from '../components/Modal'
import { Badge, Button, Card } from '../components/primitives'
import { useToast } from '../components/Toast'
import { ConnectedPanel } from './connect/ConnectedPanel'
import { EmbeddedQrPanel } from './connect/EmbeddedQrPanel'
import { ScanWaitingPanel } from './connect/ScanWaitingPanel'
import { useScanPolling } from './connect/useScanPolling'
import type { ViewId } from '../App'

type Phase = 'idle' | 'starting' | 'waiting' | 'approved' | 'expired' | 'error'
type ScanMode = 'embed' | 'popup'

const POPUP_NAME = 'wecom-login'
const POPUP_FEATURES = 'width=520,height=760'

export function Connect({
  status,
  configured,
  onConnected,
  onDisconnected,
  onGo,
}: {
  status: AdminStatus | null
  configured: boolean
  onConnected: () => void
  onDisconnected: () => void
  onGo: (view: ViewId) => void
}) {
  const [attempt, setAttempt] = useState<AuthBegin | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [scanMode, setScanMode] = useState<ScanMode>('embed')
  const [deadline, setDeadline] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [message, setMessage] = useState('')
  const [popup, setPopup] = useState<Window | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [account, setAccount] = useState<UpstreamAccount | null>(null)
  const [accountError, setAccountError] = useState('')
  const [accountLoading, setAccountLoading] = useState(false)
  const [accountUpdatedAt, setAccountUpdatedAt] = useState<number | null>(null)
  const { toast } = useToast()

  const refreshAccount = useCallback(async () => {
    setAccountLoading(true)
    const data = await adminApi.account().catch((error) => {
      console.error('获取上游账户信息失败：', error)
      setAccountError(error instanceof Error ? error.message : '获取账户信息失败')
      return null
    })
    if (data) {
      setAccount(data)
      setAccountError('')
      setAccountUpdatedAt(Date.now())
    }
    setAccountLoading(false)
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (status?.status !== 'active' && phase !== 'approved') return
    void refreshAccount()
    const timer = setInterval(() => void refreshAccount(), 60000)
    return () => clearInterval(timer)
  }, [status?.status, phase, refreshAccount])

  const refreshScan = useScanPolling({
    attempt,
    active: phase === 'waiting',
    intervalMs: 1500,
    onOutcome: (outcome) => {
      if (outcome.kind === 'approved') {
        popup?.close()
        setPopup(null)
        setAttempt(null)
        setPhase('approved')
        toast('企业微信扫码成功，上游服务已连接')
        onConnected()
        return
      }
      setPhase(outcome.status)
      setMessage(outcome.message)
    },
  })

  // 倒计时归零后再等 3 秒仍无结果，兜底结束等待，避免永远停在 waiting
  useEffect(() => {
    if (phase !== 'waiting' || !deadline) return
    if (now < deadline + 3000) return
    setPhase('expired')
    setMessage('登录等待超时，二维码已失效，请重新发起扫码')
  }, [now, deadline, phase])

  const begin = (mode: ScanMode = 'embed'): void => {
    if (!configured) {
      toast('请先在设置中填写上游平台地址', 'error')
      onGo('settings')
      return
    }
    setScanMode(mode)
    setPhase('starting')
    setMessage('')
    if (mode === 'embed') {
      popup?.close()
      setPopup(null)
    }
    // 仅弹窗模式需要新窗口；网页端必须先在点击事件内占位，否则异步 open 会被拦截
    const inShell = Boolean((window as { desktop?: unknown }).desktop)
    const placeholder = mode === 'popup' && !inShell ? window.open('', POPUP_NAME, POPUP_FEATURES) : null
    if (placeholder) setPopup(placeholder)

    adminApi.beginAuth(mode)
      .then((data) => {
        if (mode === 'embed') {
          if (!data.qr_data_url) {
            placeholder?.close()
            setAttempt(null)
            setPopup(null)
            setMessage('上游未返回二维码图片，请使用下方「新窗口登录」')
            setPhase('error')
            return
          }
          setAttempt(data)
          setDeadline(Date.now() + data.expires_in * 1000)
          setPhase('waiting')
          return
        }
        setAttempt(data)
        setDeadline(Date.now() + data.expires_in * 1000)
        setPhase('waiting')
        if (placeholder) {
          placeholder.location.href = data.auth_url
          return
        }
        const win = window.open(data.auth_url, POPUP_NAME, POPUP_FEATURES)
        setPopup(win)
        if (!win) toast('扫码窗口被浏览器拦截，请允许弹窗后点击「重新打开扫码窗口」', 'error')
      })
      .catch((error) => {
        console.error(error)
        placeholder?.close()
        setPopup(null)
        setAttempt(null)
        setMessage(error instanceof Error ? error.message : '发起扫码失败')
        setPhase('error')
      })
  }

  const reopen = (): void => {
    if (!attempt) return
    const win = window.open(attempt.auth_url, POPUP_NAME, POPUP_FEATURES)
    setPopup(win)
    if (!win) toast('扫码窗口被浏览器拦截，请允许本站弹窗后重试', 'error')
  }

  const cancel = (): void => {
    popup?.close()
    setPopup(null)
    setAttempt(null)
    setScanMode('embed')
    setPhase('idle')
    setMessage('')
    setAccount(null)
    setAccountError('')
    setAccountUpdatedAt(null)
  }

  const disconnect = (): void => {
    setDisconnecting(true)
    adminApi.disconnect()
      .then(() => {
        cancel()
        setConfirming(false)
        toast('已退出登录，本地令牌已清除')
        onDisconnected()
      })
      .catch((error) => {
        console.error(error)
        toast(error instanceof Error ? error.message : '退出登录失败', 'error')
      })
      .finally(() => setDisconnecting(false))
  }

  const connected = status?.status === 'active'
  const showQrFlow = phase === 'starting' || phase === 'waiting' || phase === 'expired' || phase === 'error'
  const showConnected = phase === 'approved' || (connected && !showQrFlow)
  const remaining = Math.max(0, deadline - now)
  const waitingEmbed = phase === 'waiting' && attempt?.mode === 'embed' && Boolean(attempt?.qr_data_url)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="title-text">上游连接</h1>
        <p className="muted-text mt-1.5">使用企业微信扫描上游平台二维码，授权本地中转服务访问远端大模型。此处仅连接上游，与登录管理后台的账号密码互不影响。</p>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${connected ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/10'}`}>
              {connected ? <CheckCircle2 className="h-5 w-5" /> : <LockKeyhole className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="subtitle-text">{connected ? '上游已连接' : '等待连接上游平台'}</h2>
              <p className="muted-text mt-0.5">
                {!configured
                  ? '未配置上游地址，扫码不可用'
                  : connected
                    ? `上游用户：${account?.profile?.nickname || status?.user?.nickname || status?.user?.username || '认证后显示'}${
                        account?.profile?.position ? ` · ${account.profile.position}` : ''
                      }`
                    : `上游用户：${status?.user?.username || '认证后显示'}`}
              </p>
            </div>
          </div>
          <Badge tone={connected ? 'success' : phase === 'waiting' ? 'info' : 'warning'} pulse={connected || phase === 'waiting'}>
            {connected ? '已授权' : phase === 'waiting' ? '扫码中' : '未授权'}
          </Badge>
        </div>
      </Card>

      <ConfirmDialog
        open={confirming}
        title="退出登录"
        detail="将清除本机保存的上游令牌并停止自动续期，正在使用中转服务的客户端会立即失去上游访问能力。"
        onCancel={() => setConfirming(false)}
        onConfirm={disconnect}
        loading={disconnecting}
      />

      {!showConnected ? (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <Card
          className="lg:col-span-3"
          title="企业微信扫码"
          subtitle={waitingEmbed ? '使用企业微信扫描页面内二维码，完成后自动回到这里' : '支持扫码登录与新窗口登录，完成后自动回到这里'}
        >
          {phase === 'idle' || phase === 'starting' || phase === 'expired' || phase === 'error' ? (
            <>
              <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center dark:border-slate-700 dark:bg-slate-800/30">
                <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-card dark:bg-slate-800">
                  {phase === 'error' ? <TriangleAlert className="h-7 w-7 text-rose-500" /> : <QrCode className="h-7 w-7 text-brand-500" />}
                </div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                  {phase === 'expired'
                    ? '二维码已过期'
                    : phase === 'error'
                      ? '扫码发起失败'
                      : phase === 'starting'
                        ? (scanMode === 'embed' ? '正在获取企业微信二维码…' : '正在发起扫码登录…')
                        : '开始连接远端大模型服务'}
                </p>
                <p className="muted-text mt-2 max-w-sm">
                  {message || (scanMode === 'popup'
                    ? '点击下方按钮打开企业微信扫码窗口；服务端会自动保存访问令牌并在到期前续期。'
                    : '点击下方按钮获取企业微信二维码；服务端会自动保存访问令牌并在到期前续期，无需反复扫码。')}
                </p>
                <div className="mt-6">
                  <Button onClick={() => begin('embed')} loading={phase === 'starting' && scanMode === 'embed'} disabled={phase === 'starting'}>
                    <QrCode className="h-4 w-4" /> {phase === 'expired' || phase === 'error' ? '重新获取二维码' : '扫码登录'}
                  </Button>
                </div>
              </div>
              <div className="mt-5 flex justify-center">
                <Button variant="secondary" onClick={() => begin('popup')} loading={phase === 'starting' && scanMode === 'popup'} disabled={phase === 'starting'}>
                  <ExternalLink className="h-4 w-4" /> 新窗口登录
                </Button>
              </div>
            </>
          ) : attempt && attempt.mode === 'embed' && attempt.qr_data_url ? (
            <EmbeddedQrPanel
              remaining={remaining}
              qrDataUrl={attempt.qr_data_url}
              onRefreshQr={() => begin('embed')}
              onRefreshStatus={() => void refreshScan()}
              onCancel={cancel}
              onUsePopup={() => begin('popup')}
            />
          ) : attempt ? (
            <ScanWaitingPanel
              attempt={attempt}
              remaining={remaining}
              onRefresh={() => void refreshScan()}
              onCancel={cancel}
              onReopenPopup={reopen}
            />
          ) : null}
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card title="连接步骤" subtitle="约 1 分钟即可完成">
            <ol className="space-y-4">
              {[
                ['发起扫码', '点击左侧按钮，服务端向远端平台申请一次性登录票据'],
                ['企业微信扫码', '用企业微信扫描页面二维码，并确认登录授权'],
                ['自动续期', '服务端保存令牌，剩余 10 分钟时自动刷新'],
              ].map(([title, detail], index) => (
                <li key={title} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">{index + 1}</span>
                  <div>
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{title}</p>
                    <p className="muted-text mt-0.5">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          <Card title="安全说明">
            <div className="space-y-3 text-xs leading-6 text-slate-500 dark:text-slate-400">
              <p>令牌仅保存在本机用户数据目录，不会出现在任何管理接口响应中。</p>
              <p>扫码尝试与当前桌面会话绑定，局域网内的其他设备无法冒领登录结果。</p>
              <p>如需更换上游账号，重新扫码即可覆盖旧会话。</p>
            </div>
          </Card>
        </div>
      </div>
      ) : (
        <ConnectedPanel
          status={status}
          account={account}
          accountError={accountError}
          accountLoading={accountLoading}
          accountUpdatedAt={accountUpdatedAt}
          onRefreshAccount={() => void refreshAccount()}
          onRebegin={() => begin('embed')}
          onDisconnect={() => setConfirming(true)}
        />
      )}
    </div>
  )
}
