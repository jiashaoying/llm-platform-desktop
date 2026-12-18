#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const serviceDir = join(root, 'service')
const dataDir = mkdtempSync(join(tmpdir(), 'llm-platform-desktop-'))
const mockPort = 19100
const port = 19101
const base = `http://127.0.0.1:${port}`
const delay = (ms) => new Promise((done) => setTimeout(done, ms))

const mock = spawn(process.execPath, [join(serviceDir, 'dev/mock-platform.mjs')], {
  cwd: serviceDir,
  stdio: ['ignore', 'pipe', 'pipe'],
})
const server = spawn(process.execPath, [join(serviceDir, 'server.mjs')], {
  cwd: serviceDir,
  env: {
    ...process.env,
    UPSTREAM_BASE_URL: `http://127.0.0.1:${mockPort}`,
    HOST: '127.0.0.1',
    PORT: String(port),
    DATA_DIR: dataDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})

const children = [mock, server]
for (const child of children) {
  child.stdout.on('data', () => undefined)
  child.stderr.on('data', (chunk) => process.stderr.write(`[verify] ${chunk}`))
}

function check(condition, label) {
  if (!condition) throw new Error(`校验失败：${label}`)
  console.log(`  ✓ ${label}`)
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(800) })
      if (response.ok) return
    } catch {
      await delay(200)
    }
  }
  throw new Error(`服务未能启动：${url}`)
}

function cookies(headers) {
  return headers.getSetCookie().map((item) => item.split(';')[0]).join('; ')
}

async function request(path, options = {}) {
  const { body, headers, ...rest } = options
  const response = await fetch(`${base}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => null)
  return { response, body: payload }
}

try {
  console.log('1. 等待 mock 上游与中转服务就绪')
  await waitFor(`http://127.0.0.1:${mockPort}/mock/state`)
  await waitFor(`${base}/healthz`)

  console.log('2. 校验桌面 UI 由中转服务同源提供')
  const html = await fetch(base).then((response) => response.text())
  check(html.includes('LLM Platform Desktop'), '首页返回桌面客户端界面')
  check(!html.includes('<script>'), '页面未使用被 CSP 拦截的内联脚本')

  console.log('3. 校验管理后台账号密码登录')
  const initialState = await request('/api/admin/auth/state')
  check(initialState.body?.setup_required === true, '首次启动需要初始化管理员账号')
  check(initialState.body?.authenticated === false, '未登录时管理会话为空')

  const weak = await request('/api/admin/auth/setup', { method: 'POST', body: { username: 'ad', password: 'short' } })
  check(weak.response.status === 400, '拒绝不合规的账号或密码')

  const setup = await request('/api/admin/auth/setup', {
    method: 'POST',
    body: { username: 'admin', password: 'verify-pass-123' },
  })
  check(setup.response.status === 200, '初始化管理员账号成功')
  const setupCookie = cookies(setup.response.headers)
  check(setupCookie.includes('admin_session='), '初始化后直接下发管理会话 Cookie')

  const duplicate = await request('/api/admin/auth/setup', {
    method: 'POST',
    body: { username: 'other', password: 'verify-pass-123' },
  })
  check(duplicate.response.status === 409, '已初始化后拒绝重复创建账号')

  const wrong = await request('/api/admin/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'wrong-password' },
  })
  check(wrong.response.status === 401, '错误密码登录被拒绝')

  const login = await request('/api/admin/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'verify-pass-123' },
  })
  check(login.response.status === 200, '账号密码登录成功')
  const auth = { Cookie: cookies(login.response.headers) }
  check(auth.Cookie.includes('admin_session='), '登录后下发管理会话 Cookie')

  const session = await request('/api/admin/session', { headers: auth })
  check(session.body?.user?.username === 'admin', '管理会话用户来自账号密码')

  console.log('4. 校验内嵌二维码扫码登录')
  const embedBegun = await request('/api/admin/auth/begin', {
    method: 'POST',
    headers: auth,
    body: { mode: 'embed' },
  })
  check(embedBegun.response.status === 200, '内嵌扫码发起成功')
  check(embedBegun.body?.mode === 'embed', '返回内嵌扫码模式')
  check(typeof embedBegun.body?.auth_url === 'string' && embedBegun.body.auth_url.includes('/mock/qr?'), '返回扫码页地址')
  const qrDataUrl = String(embedBegun.body?.qr_data_url || '')
  check(qrDataUrl.startsWith('data:image/png;base64,'), '返回 PNG data URL 二维码')
  const qrBytes = Buffer.from(qrDataUrl.slice('data:image/png;base64,'.length), 'base64')
  check(
    qrBytes.length > 8 && qrBytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    '二维码图片为合法 PNG',
  )
  const mockStateAfterQr = await fetch(`http://127.0.0.1:${mockPort}/mock/state`).then((response) => response.json())
  check(mockStateAfterQr.qrFetches >= 1, '内嵌扫码抓取了企业微信扫码页')
  check(mockStateAfterQr.qrImageFetches >= 1, '内嵌扫码抓取了企业微信二维码图片')
  const embedBindCookie = cookies(embedBegun.response.headers)
  check(embedBindCookie.includes('admin_bind='), '内嵌扫码下发绑定 Cookie')
  const embedAttemptId = embedBegun.body.attempt_id

  const embedApproval = await fetch(`http://127.0.0.1:${mockPort}/mock/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  check(embedApproval.ok, 'mock 上游确认内嵌扫码授权')

  let embedApproved = false
  let embedIssuedSession = false
  for (let index = 0; index < 20; index += 1) {
    const polled = await request(`/api/admin/auth/attempt?attempt=${embedAttemptId}`, {
      headers: { Cookie: `${auth.Cookie}; ${embedBindCookie}` },
    })
    if (polled.response.headers.getSetCookie().some((item) => item.startsWith('admin_session='))) {
      embedIssuedSession = true
    }
    if (polled.body?.status === 'approved') {
      embedApproved = true
      break
    }
    await delay(350)
  }
  check(embedApproved, '内嵌扫码审批通过')
  check(!embedIssuedSession, '内嵌扫码完成不再签发管理会话 Cookie')
  const afterEmbedScan = await request('/api/admin/session', { headers: auth })
  check(afterEmbedScan.body?.user?.username === 'admin', '内嵌扫码后管理会话仍来自账号密码')
  const statusAfterEmbed = await request('/api/admin/status', { headers: auth })
  check(statusAfterEmbed.body?.status === 'active', '内嵌扫码后上游状态为已连接')
  const mockStateAfterPoll = await fetch(`http://127.0.0.1:${mockPort}/mock/state`).then((response) => response.json())
  check(mockStateAfterPoll.qrLongPolls >= 1, '内嵌扫码通过 qrConnect 长轮询获取状态')
  const embedDisconnected = await request('/api/admin/upstream/disconnect', { method: 'POST', headers: auth })
  check(embedDisconnected.body?.ok === true, '内嵌扫码测试后重置上游连接')

  console.log('5. 校验企业微信弹窗扫码只连接上游、不签发管理会话')
  const unauthScan = await request('/api/admin/auth/begin', { method: 'POST' })
  check(unauthScan.response.status === 401, '未登录管理后台时不能发起扫码')

  const begun = await request('/api/admin/auth/begin', { method: 'POST', headers: auth })
  check(begun.response.status === 200, '已登录时发起扫码连接成功')
  const bindCookie = cookies(begun.response.headers)
  check(bindCookie.includes('admin_bind='), '下发扫码绑定 Cookie')
  const attemptId = begun.body.attempt_id

  const approval = await fetch(`http://127.0.0.1:${mockPort}/mock/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  check(approval.ok, 'mock 上游确认扫码授权')

  let approved = false
  let scanIssuedSession = false
  for (let index = 0; index < 12; index += 1) {
    const polled = await request(`/api/admin/auth/attempt?attempt=${attemptId}`, {
      headers: { Cookie: `${auth.Cookie}; ${bindCookie}` },
    })
    if (polled.response.headers.getSetCookie().some((item) => item.startsWith('admin_session='))) {
      scanIssuedSession = true
    }
    if (polled.body?.status === 'approved') {
      approved = true
      break
    }
    await delay(350)
  }
  check(approved, 'mock 上游扫码审批通过')
  check(!scanIssuedSession, '扫码完成不再签发管理会话 Cookie')
  const afterScan = await request('/api/admin/session', { headers: auth })
  check(afterScan.body?.user?.username === 'admin', '扫码后管理会话仍来自账号密码')

  console.log('6. 校验管理 API 与租户 CRUD')
  const status = await request('/api/admin/status', { headers: auth })
  check(status.body?.status === 'active', '上游状态为已连接')
  check(status.body?.lan_urls?.length > 0, '返回局域网访问地址')
  check(
    status.body?.last_refresh_error === null || typeof status.body?.last_refresh_error === 'string',
    '续期错误字段为可渲染文案',
  )
  const models = await request('/api/admin/models', { headers: auth })
  check(models.body?.models?.length > 0, '返回上游模型列表')

  const account = await request('/api/admin/upstream/account', { headers: auth })
  check(account.body?.profile?.nickname === '测试用户', '返回上游用户姓名')
  check(account.body?.quota?.credits_limit === 1000, '返回总额度')
  check(account.body?.quota?.credits_remaining > 0, '返回剩余积分')
  check(account.body?.quota?.has_paid_credits === true, '返回是否已购积分')

  const created = await request('/api/admin/tenants', {
    method: 'POST',
    headers: auth,
    body: { name: '验证客户端', note: '自动化验证' },
  })
  check(created.body?.tenant?.key?.startsWith('sk-lap-'), '创建租户并签发 API Key')
  const tenant = created.body.tenant
  const listed = await request('/api/admin/tenants', { headers: auth })
  check(listed.body?.tenants?.some((item) => item.id === tenant.id), '租户列表包含新租户')

  const rotated = await request(`/api/admin/tenants/${tenant.id}/rotate`, { method: 'POST', headers: auth })
  check(rotated.body?.tenant?.key !== tenant.key, '轮换后 Key 发生变化')

  const chat = await request('/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${rotated.body.tenant.key}` },
    body: { model: 'mock-large', messages: [{ role: 'user', content: '你好' }], stream: false },
  })
  check(chat.response.status === 200, '租户 Key 可调用 OpenAI 兼容接口')

  const detail = await request(`/api/admin/tenants/${tenant.id}`, { headers: auth })
  check(detail.body?.tenant?.id === tenant.id, '返回单一租户详情')
  check(detail.body?.stats?.requests > 0, '租户详情包含窗口内请求统计')
  check(detail.body?.stats?.recent?.length > 0, '租户详情包含最近调用记录')
  check(Array.isArray(detail.body?.stats?.models), '租户详情包含模型分布')
  check(detail.body?.stats?.tokens?.total >= 0, '租户详情包含 Token 用量')

  const missingDetail = await request('/api/admin/tenants/t_not_exist', { headers: auth })
  check(missingDetail.response.status === 404, '不存在的租户详情返回 404')

  const deleted = await request(`/api/admin/tenants/${tenant.id}`, { method: 'DELETE', headers: auth })
  check(deleted.body?.ok === true, '删除租户成功')

  const disconnected = await request('/api/admin/upstream/disconnect', { method: 'POST', headers: auth })
  check(disconnected.body?.ok === true, '断开上游连接成功')
  const afterDisconnect = await request('/api/admin/status', { headers: auth })
  check(afterDisconnect.body?.status !== 'active', '断开后上游状态不再是已连接')
  const sessionAfterDisconnect = await request('/api/admin/session', { headers: auth })
  check(sessionAfterDisconnect.response.status === 200, '断开上游后管理会话仍然有效')

  console.log('7. 校验修改管理密码')
  const changed = await request('/api/admin/auth/password', {
    method: 'POST',
    headers: auth,
    body: { current_password: 'verify-pass-123', new_password: 'verify-pass-456' },
  })
  check(changed.response.status === 200, '修改管理密码成功')
  const oldLogin = await request('/api/admin/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'verify-pass-123' },
  })
  check(oldLogin.response.status === 401, '旧密码不再可用')
  const newLogin = await request('/api/admin/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'verify-pass-456' },
  })
  check(newLogin.response.status === 200, '新密码可以登录')
  console.log('\n全部端到端验证通过。')
} finally {
  for (const child of children) child.kill('SIGTERM')
  await Promise.all(children.map((child) => child.exitCode === null
    ? new Promise((done) => child.once('exit', done))
    : Promise.resolve()))
  await delay(200)
  try {
    rmSync(dataDir, { recursive: true, force: true })
  } catch (error) {
    console.error('清理临时目录失败：', error)
  }
}
