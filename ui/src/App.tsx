import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  Boxes,
  Cpu,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Plug,
  RefreshCw,
  Settings2,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { adminApi, ApiError } from './api/client'
import { desktop, type DesktopInfo } from './api/desktop'
import type { AdminStatus, Session } from './api/types'
import { Badge, Button } from './components/primitives'
import { ToastProvider, useToast } from './components/Toast'
import { Uptime } from './components/Uptime'
import { AdminLogin } from './views/AdminLogin'
import { Dashboard } from './views/Dashboard'
import { Connect } from './views/Connect'
import { Tenants } from './views/Tenants'
import { ModelsLogs } from './views/ModelsLogs'
import { Settings } from './views/Settings'

export type ViewId = 'dashboard' | 'connect' | 'tenants' | 'models' | 'settings'

const navigation: { id: ViewId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: '服务概览', icon: LayoutDashboard },
  { id: 'connect', label: '上游连接', icon: Plug },
  { id: 'tenants', label: '租户管理', icon: KeyRound },
  { id: 'models', label: '模型与日志', icon: Boxes },
  { id: 'settings', label: '设置', icon: Settings2 },
]

function Shell() {
  const [view, setView] = useState<ViewId>('dashboard')
  const [session, setSession] = useState<Session | null>(null)
  const [sessionChecked, setSessionChecked] = useState(false)
  const [status, setStatus] = useState<AdminStatus | null>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [info, setInfo] = useState<DesktopInfo | null>(null)
  const [serviceAlert, setServiceAlert] = useState('')
  const { toast } = useToast()

  const refreshHealth = useCallback(async () => {
    const health = await adminApi.health().catch((error) => {
      console.error('获取健康状态失败：', error)
      return null
    })
    if (health) setConfigured(health.upstream.configured)
  }, [])

  const refreshStatus = useCallback(async () => {
    const next = await adminApi.status().catch((error) => {
      if (!(error instanceof ApiError && error.status === 401)) console.error('获取服务状态失败：', error)
      return null
    })
    setStatus(next)
  }, [])

  const refreshSession = useCallback(async () => {
    const next = await adminApi.session().catch((error) => {
      if (!(error instanceof ApiError && error.status === 401)) console.error('获取登录态失败：', error)
      return null
    })
    setSession(next)
    setSessionChecked(true)
  }, [])

  // 管理后台登录成功后拉齐登录态与业务数据；管理会话与上游扫码完全独立
  const handleAuthed = useCallback(() => {
    setView('dashboard')
    void refreshSession()
    void refreshStatus()
    void refreshHealth()
  }, [refreshHealth, refreshSession, refreshStatus])

  useEffect(() => {
    void desktop().getInfo().then(setInfo).catch((error) => console.error(error))
    void refreshSession()
    void refreshStatus()
    void refreshHealth()
    const healthTimer = setInterval(() => void refreshHealth(), 5000)
    // 定时同步服务状态，避免运行时长、令牌到期时间等信息停留在首次拉取的快照
    const statusTimer = setInterval(() => void refreshStatus(), 15000)
    const off = desktop().onServiceEvent((event) => {
      if (event.type === 'crashed') {
        setServiceAlert(`中转服务意外退出（代码 ${event.status.exitCode}），请重新启动。`)
        toast('中转服务已退出', 'error')
      } else {
        setServiceAlert('')
        toast('中转服务已重新启动')
        void refreshStatus()
        void refreshHealth()
      }
    })
    return () => {
      clearInterval(healthTimer)
      clearInterval(statusTimer)
      off()
    }
  }, [refreshHealth, refreshSession, refreshStatus, toast])

  useEffect(() => {
    void desktop().getSettings().then((settings) => {
      const dark = settings.theme === 'dark'
        || (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.classList.toggle('dark', dark)
    }).catch((error) => console.error(error))
  }, [])

  const restart = async (): Promise<void> => {
    try {
      await desktop().restartService()
    } catch (error) {
      toast(error instanceof Error ? error.message : '重启服务失败', 'error')
      return
    }
    setServiceAlert('')
    await refreshStatus()
    await refreshHealth()
    toast('服务已重启')
  }

  if (!sessionChecked) {
    return (
      <div className="app-drag-region flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-[#0F172A]">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> 正在连接本地中转服务…
        </div>
      </div>
    )
  }

  // 管理后台必须先通过账号密码登录，上游是否已连接不参与此处判断
  if (!session) return <AdminLogin onAuthed={handleAuthed} />

  const connected = status?.status === 'active'
  const needsLogin = configured === true && !connected

  return (
    <div className="min-h-screen bg-[#F8FAFC] transition-colors dark:bg-[#0F172A]">
      <header className={`app-drag-region fixed inset-x-0 top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/90 pr-6 backdrop-blur-xl dark:border-slate-700/60 dark:bg-slate-900/90 ${info?.platform === 'darwin' ? 'pl-[84px]' : 'pl-6'}`}>
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">LLM Platform Desktop</p>
            <p className="text-[11px] text-slate-400">本地大模型 API 中转服务</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {configured !== null && (
            <Badge tone={connected ? 'success' : configured ? 'warning' : 'neutral'} pulse={connected}>
              {connected ? '上游已连接' : configured ? '等待连接上游' : '上游未配置'}
            </Badge>
          )}
          <span className="hidden text-xs text-slate-400 lg:inline">{info?.serviceUrl || '服务启动中…'}</span>
          <Button variant="ghost" className="app-no-drag" onClick={() => void restart()} title="重启中转服务">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div className="flex pt-16">
        <aside className="glass-sidebar sticky top-16 flex h-[calc(100vh-4rem)] w-60 shrink-0 flex-col p-4 text-slate-300">
          <div className="mb-6 flex items-center gap-2 px-3 pt-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5" /> 控制台
          </div>
          <nav className="space-y-1.5">
            {navigation.map((item) => {
              const Icon = item.icon
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`group flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ${
                    active
                      ? 'bg-white/10 text-white shadow-inner'
                      : 'text-slate-400 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-brand-200' : 'text-slate-500 group-hover:text-brand-200'}`} />
                  {item.label}
                  {item.id === 'connect' && needsLogin && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amber-400" />}
                </button>
              )
            })}
          </nav>
          <div className="mt-auto space-y-3 rounded-xl border border-white/5 bg-white/[0.03] p-3 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              <span>服务运行时间 <Uptime startedAt={status?.started_at} /></span>
            </div>
            <p className="text-[11px] text-slate-500">v{info?.version || '0.2.0'} · {info?.platform || 'desktop'}</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-7">
          {serviceAlert && (
            <div className="animate-fade-up mb-5 flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              <TriangleAlert className="h-4 w-4 shrink-0" />
              <span className="flex-1">{serviceAlert}</span>
              <Button variant="danger" onClick={() => void restart()}>重新启动</Button>
            </div>
          )}
          <div key={view} className="animate-fade-up">
            {view === 'dashboard' && <Dashboard status={status} configured={configured === true} onGo={setView} onRefresh={refreshStatus} />}
            {view === 'connect' && <Connect status={status} configured={configured === true} onConnected={() => { void refreshSession(); void refreshStatus(); void refreshHealth() }} onDisconnected={() => { void refreshStatus(); void refreshHealth() }} onGo={setView} />}
            {view === 'tenants' && <Tenants authenticated={Boolean(session)} onGo={setView} />}
            {view === 'models' && <ModelsLogs authenticated={Boolean(session)} onGo={setView} />}
            {view === 'settings' && (
              <Settings
                info={info}
                session={session}
                onRestart={() => void restart()}
                onLoggedOut={handleAuthed}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  return <ToastProvider><Shell /></ToastProvider>
}
