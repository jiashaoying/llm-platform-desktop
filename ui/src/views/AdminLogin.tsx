import { useEffect, useState, type FormEvent } from 'react'
import { Eye, EyeOff, Cpu, ShieldCheck, UserRound } from 'lucide-react'
import { adminApi } from '../api/client'
import { Button, Field } from '../components/primitives'
import { useToast } from '../components/Toast'

export function AdminLogin({ onAuthed }: { onAuthed: () => void }) {
  const [checking, setChecking] = useState(true)
  const [setupRequired, setSetupRequired] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [reveal, setReveal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const { toast } = useToast()

  useEffect(() => {
    adminApi.authState()
      .then((state) => {
        setSetupRequired(state.setup_required)
        if (state.authenticated) onAuthed()
      })
      .catch((error) => {
        console.error('获取管理后台登录状态失败：', error)
        toast(error instanceof Error ? error.message : '无法连接本地中转服务', 'error')
      })
      .finally(() => setChecking(false))
  }, [onAuthed, toast])

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (submitting) return
    const name = username.trim()
    if (!name) {
      toast('请输入管理员账号', 'error')
      return
    }
    if (password.length < 8) {
      toast('密码至少 8 位', 'error')
      return
    }
    if (setupRequired && password !== confirm) {
      toast('两次输入的密码不一致', 'error')
      return
    }
    setSubmitting(true)
    const action = setupRequired
      ? adminApi.setupAdmin({ username: name, password })
      : adminApi.login({ username: name, password })
    action
      .then(() => {
        toast(setupRequired ? '管理员账号已创建' : '登录成功')
        onAuthed()
      })
      .catch((error) => {
        console.error(error)
        toast(error instanceof Error ? error.message : '登录失败', 'error')
      })
      .finally(() => setSubmitting(false))
  }

  return (
    // 无边框窗口靠渲染层拖动：整页可拖动，表单区域用 app-no-drag 保持可交互
    <div className="app-drag-region relative flex min-h-screen items-center justify-center overflow-hidden bg-[#F8FAFC] px-6 py-12 dark:bg-[#0F172A]">
      <div className="pointer-events-none absolute -top-40 -left-32 h-96 w-96 rounded-full bg-brand-200/50 blur-3xl dark:bg-brand-500/10" />
      <div className="pointer-events-none absolute -right-32 -bottom-40 h-96 w-96 rounded-full bg-indigo-200/40 blur-3xl dark:bg-indigo-500/10" />

      <div className="relative w-full max-w-md">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <p className="text-base font-semibold text-slate-900 dark:text-white">LLM Platform Desktop</p>
            <p className="text-[11px] text-slate-400">本地大模型 API 中转服务</p>
          </div>
        </div>

        <section className="app-no-drag panel p-7">
          <div className="mb-6">
            <h1 className="title-text">{setupRequired ? '初始化管理员账号' : '管理后台登录'}</h1>
            <p className="muted-text mt-1.5">
              {setupRequired
                ? '首次使用请设置管理后台的账号与密码，之后凭此登录控制台。'
                : '请输入管理员账号与密码进入控制台。'}
            </p>
          </div>

          <form className="space-y-4" onSubmit={submit}>
            <Field label="管理员账号" hint={setupRequired ? '3-32 位字母、数字或 _ . @ -' : undefined}>
              <div className="relative">
                <UserRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  className="field-input pl-9"
                  value={username}
                  autoComplete="username"
                  autoFocus
                  placeholder="admin"
                  onChange={(event) => setUsername(event.target.value)}
                />
              </div>
            </Field>

            <Field label="密码" hint={setupRequired ? '至少 8 位，建议包含字母、数字与符号' : undefined}>
              <div className="relative">
                <input
                  className="field-input pr-11"
                  type={reveal ? 'text' : 'password'}
                  value={password}
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  placeholder="请输入密码"
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setReveal((value) => !value)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                  title={reveal ? '隐藏密码' : '显示密码'}
                >
                  {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>

            {setupRequired && (
              <Field label="确认密码">
                <input
                  className="field-input"
                  type={reveal ? 'text' : 'password'}
                  value={confirm}
                  autoComplete="new-password"
                  placeholder="再次输入密码"
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </Field>
            )}

            <Button type="submit" className="w-full" loading={submitting} disabled={checking}>
              <ShieldCheck className="h-4 w-4" />
              {setupRequired ? '创建账号并进入控制台' : '登录管理后台'}
            </Button>
          </form>

          <p className="mt-5 rounded-xl bg-slate-50 px-3.5 py-3 text-[11px] leading-5 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
            管理后台使用独立的账号密码验证；企业微信扫码仅用于连接上游平台，两者互不影响。扫码失败或过期不会导致管理后台掉线。
          </p>
        </section>
      </div>
    </div>
  )
}
