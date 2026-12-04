import { useEffect, useState } from 'react'
import { Database, ExternalLink, FolderOpen, Info, KeyRound, LogOut, RefreshCw, Save, ShieldCheck } from 'lucide-react'
import { adminApi } from '../api/client'
import { desktop, type DesktopInfo, type DesktopSettings } from '../api/desktop'
import type { Session } from '../api/types'
import { ConfirmDialog } from '../components/Modal'
import { Button, Card, Field } from '../components/primitives'
import { useToast } from '../components/Toast'

function formatSessionTime(value: number | undefined): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

export function Settings({ info, session, onRestart, onLoggedOut }: {
  info: DesktopInfo | null
  session: Session | null
  onRestart: () => void
  onLoggedOut: () => void
}) {
  const [settings, setSettings] = useState<DesktopSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [confirmingLogout, setConfirmingLogout] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)
  const { toast } = useToast()

  useEffect(() => {
    desktop().getSettings()
      .then(setSettings)
      .catch((error) => console.error('读取设置失败：', error))
  }, [])

  const save = (): void => {
    if (!settings) return
    setSaving(true)
    desktop().saveSettings(settings)
      .then((next) => {
        setSettings(next)
        const dark = next.theme === 'dark'
          || (next.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
        document.documentElement.classList.toggle('dark', dark)
        toast('设置已保存，服务配置已同步')
      })
      .catch((error) => toast(error instanceof Error ? error.message : '保存失败', 'error'))
      .finally(() => setSaving(false))
  }

  const logout = (): void => {
    setLoggingOut(true)
    adminApi.logout()
      .then(() => {
        setConfirmingLogout(false)
        toast('已退出管理后台')
        onLoggedOut()
      })
      .catch((error) => {
        console.error(error)
        toast(error instanceof Error ? error.message : '退出管理后台失败', 'error')
      })
      .finally(() => setLoggingOut(false))
  }

  const changePassword = (): void => {
    if (!currentPassword || !newPassword) {
      toast('请填写当前密码与新密码', 'error')
      return
    }
    if (newPassword.length < 8) {
      toast('新密码至少 8 位', 'error')
      return
    }
    if (newPassword !== confirmPassword) {
      toast('两次输入的新密码不一致', 'error')
      return
    }
    setChangingPassword(true)
    adminApi.changePassword({ current_password: currentPassword, new_password: newPassword })
      .then(() => {
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        toast('登录密码已更新')
      })
      .catch((error) => {
        console.error(error)
        toast(error instanceof Error ? error.message : '修改密码失败', 'error')
      })
      .finally(() => setChangingPassword(false))
  }

  const openDocs = (): void => {
    void desktop().openExternal('https://github.com/deepseek-ai/deepseek-harness')
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="title-text">设置</h1>
        <p className="muted-text mt-1.5">上游平台连接参数、监听端口与界面偏好</p>
      </div>

      <Card title="上游配置" subtitle="保存后会自动同步配置并重启中转服务">
        {settings && <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Field label="上游平台地址" hint="例如 https://your-upstream.example.com">
            <input
              className="field-input"
              value={settings.upstreamBaseUrl}
              onChange={(event) => setSettings({ ...settings, upstreamBaseUrl: event.target.value })}
              placeholder="https://your-upstream.example.com"
            />
          </Field>
          <Field label="监听地址" hint="0.0.0.0 允许局域网客户端访问">
            <input
              className="field-input"
              value={settings.host}
              onChange={(event) => setSettings({ ...settings, host: event.target.value })}
            />
          </Field>
          <Field label="监听端口" hint="端口被占用时桌面端会自动选择 9101-9200 中的可用端口">
            <input
              type="number"
              min={1024}
              max={65535}
              className="field-input"
              value={settings.port}
              onChange={(event) => setSettings({ ...settings, port: Number.parseInt(event.target.value, 10) || 9100 })}
            />
          </Field>
          <Field label="界面主题">
            <select
              className="field-input cursor-pointer"
              value={settings.theme}
              onChange={(event) => {
                const theme = event.target.value as DesktopSettings['theme']
                setSettings({ ...settings, theme })
                const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
                document.documentElement.classList.toggle('dark', dark)
              }}
            >
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </Field>
        </div>}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button onClick={save} loading={saving}><Save className="h-4 w-4" /> 保存设置</Button>
          <Button variant="secondary" onClick={onRestart}><RefreshCw className="h-4 w-4" /> 重启服务</Button>
        </div>
      </Card>

      {session && (
        <Card title="管理账号" subtitle="账号密码验证独立于企业微信扫码，仅影响控制台接口访问">
          <div className="space-y-3 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800/50">
              <span>登录用户</span>
              <span className="font-medium text-slate-700 dark:text-slate-200">{session.user.nickname || session.user.username}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800/50">
              <span>会话到期</span>
              <span className="font-mono font-medium tabular-nums text-slate-700 dark:text-slate-200">{formatSessionTime(session.expires_at)}</span>
            </div>

            <div className="rounded-xl border border-slate-200/80 px-4 py-3.5 dark:border-slate-700/60">
              <p className="mb-3 flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                <KeyRound className="h-3.5 w-3.5" /> 修改登录密码
              </p>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                <Field label="当前密码">
                  <input
                    className="field-input"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                  />
                </Field>
                <Field label="新密码" hint="至少 8 位">
                  <input
                    className="field-input"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                  />
                </Field>
                <Field label="确认新密码">
                  <input
                    className="field-input"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                  />
                </Field>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="flex-1">修改后其他设备上的管理会话会立即失效，需要重新登录。</p>
                <Button onClick={changePassword} loading={changingPassword}>
                  <Save className="h-4 w-4" /> 更新密码
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60">
              <p className="flex-1">退出后管理接口立即失效，需要重新使用账号密码登录；上游连接与局域网中转服务不受影响。</p>
              <Button variant="danger" onClick={() => setConfirmingLogout(true)} disabled={loggingOut}>
                <LogOut className="h-4 w-4" /> 退出管理后台
              </Button>
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="关于" subtitle="桌面客户端与本地中转服务">
          <div className="space-y-3 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800/50">
              <span>应用版本</span><span className="font-medium text-slate-700 dark:text-slate-200">v{info?.version || '—'}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800/50">
              <span>运行平台</span><span className="font-medium text-slate-700 dark:text-slate-200">{info?.platform || '—'}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800/50">
              <span>服务地址</span><span className="font-medium text-slate-700 dark:text-slate-200">{info?.serviceUrl || '—'}</span>
            </div>
            <Button variant="ghost" onClick={openDocs} className="w-full">
              <ExternalLink className="h-4 w-4" /> 查看参考项目文档
            </Button>
          </div>
        </Card>

        <Card title="数据与存储" subtitle="所有敏感信息仅保存在本机">
          <div className="space-y-3 text-xs text-slate-500 dark:text-slate-400">
            <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/50">
              <p className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200"><Database className="h-3.5 w-3.5" /> 数据目录</p>
              <p className="mt-1 break-all font-mono text-[11px]">{info?.dataDir || '—'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/50">
              <p className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200"><FolderOpen className="h-3.5 w-3.5" /> 日志目录</p>
              <p className="mt-1 break-all font-mono text-[11px]">{info?.logsDir || '—'}</p>
            </div>
            <div className="flex gap-2 rounded-xl bg-brand-50 px-4 py-3 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>上游令牌与租户 Key 以 0600 权限落盘，管理接口仅返回白名单字段。</span>
            </div>
            <p className="flex items-start gap-2"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />对外提供 /v1/chat/completions 与 /v1/messages，兼容 OpenAI 与 Anthropic 客户端。</p>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmingLogout}
        title="退出管理后台"
        detail="将注销当前管理会话并清除登录凭据，管理接口会立即失效，需要重新输入账号密码登录才能继续操作。上游连接、租户 Key 与局域网中转服务不受影响。"
        onCancel={() => setConfirmingLogout(false)}
        onConfirm={logout}
        loading={loggingOut}
      />
    </div>
  )
}
