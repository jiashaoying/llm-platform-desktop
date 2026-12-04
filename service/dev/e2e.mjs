#!/usr/bin/env node
// 全链路自测：拉起 mock 上游与本地服务，走完扫码登录 → 租户 → OpenAI/Anthropic 双向调用 → 过期透明刷新。
import { spawn } from 'node:child_process'
import { rm, stat } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MOCK_PORT = 19100
const SERVER_PORT = 19101
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`
const BASE = `http://127.0.0.1:${SERVER_PORT}`
const DATA_DIR = join(ROOT, 'dev', '.e2e-data')

const results = []
const jar = new Map()
const children = []

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

function cookieHeader() {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function captureCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  for (const item of list) {
    const pair = item.split(';')[0]
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    if (value) jar.set(name, value)
    else jar.delete(name)
  }
}

async function request(base, path, { method = 'GET', body, headers = {} } = {}) {
  const h = { ...headers }
  if (jar.size && base === BASE) h.cookie = cookieHeader()
  if (body !== undefined) h['Content-Type'] = 'application/json'
  const res = await fetch(base + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (base === BASE) captureCookies(res)
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // non-JSON body
  }
  return { status: res.status, text, json, headers: res.headers }
}

async function step(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`✔ ${name}`)
  } catch (err) {
    results.push({ name, ok: false, error: err })
    console.log(`✖ ${name}\n  ${err.stack || err.message}`)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || '断言失败')
}

async function waitUrl(url, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await sleep(120)
  }
  throw new Error(`等待服务超时：${url}`)
}

function launch(args, env) {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (chunk) => process.env.E2E_VERBOSE && process.stdout.write(`[child] ${chunk}`))
  child.stderr.on('data', (chunk) => process.stdout.write(`[child:err] ${chunk}`))
  children.push(child)
  return child
}

function parseSSE(text) {
  return text
    .split(/\n\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const eventMatch = block.match(/^event: (.+)$/m)
      const dataMatch = block.match(/^data: (.*)$/ms)
      return {
        event: eventMatch ? eventMatch[1].trim() : 'message',
        data: dataMatch ? dataMatch[1].trim() : '',
      }
    })
}

async function main() {
  await rm(DATA_DIR, { recursive: true, force: true })

  launch(['dev/mock-platform.mjs'], { MOCK_PORT: String(MOCK_PORT), MOCK_HOST: '127.0.0.1' })
  await waitUrl(`${MOCK_BASE}/mock/state`)

  launch(['server.mjs'], {
    HOST: '127.0.0.1',
    PORT: String(SERVER_PORT),
    UPSTREAM_BASE_URL: MOCK_BASE,
    DATA_DIR: 'dev/.e2e-data',
    DEFAULT_MODEL: 'mock-large',
    ADMIN_SESSION_TTL_MS: String(7 * 24 * 3600_000),
  })
  await waitUrl(`${BASE}/healthz`)

  let tenantKey = ''
  let lastSessionCookie = ''

  await step('静态页与健康检查', async () => {
    const page = await request(BASE, '/')
    assert(page.status === 200, `首页状态 ${page.status}`)
    assert(page.text.includes('LLM Platform Desktop'), '首页缺少标题')
    assert(page.headers.get('content-security-policy'), '缺少 CSP 头')
    const health = await request(BASE, '/healthz')
    assert(health.status === 200 && health.json.ok === true, 'healthz 异常')
    assert(health.json.upstream.configured === true, 'upstream 未配置')
  })

  await step('未授权访问 /v1/models 返回 401', async () => {
    const res = await request(BASE, '/v1/models')
    assert(res.status === 401, `状态 ${res.status}`)
  })

  await step('管理后台账号密码登录（独立于扫码）', async () => {
    const state = await request(BASE, '/api/admin/auth/state')
    assert(state.json.setup_required === true, '首次启动应需要初始化管理员账号')
    const setup = await request(BASE, '/api/admin/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'e2e-pass-123' },
    })
    assert(setup.status === 200, `setup 状态 ${setup.status}：${setup.text}`)
    assert(jar.has('admin_session'), '初始化后未签发管理会话 cookie')
    lastSessionCookie = jar.get('admin_session')
    const session = await request(BASE, '/api/admin/session')
    assert(session.status === 200, `session 状态 ${session.status}`)
    assert(session.json.user.username === 'admin', '管理会话用户不匹配')
  })

  await step('扫码连接上游（mock 自动确认，不签发管理会话）', async () => {
    const before = jar.get('admin_session')
    const begin = await request(BASE, '/api/admin/auth/begin', { method: 'POST', body: {} })
    assert(begin.status === 200, `begin 状态 ${begin.status}：${begin.text}`)
    const attemptId = begin.json.attempt_id
    assert(jar.has('admin_bind'), '缺少 admin_bind cookie')
    const end = Date.now() + 30_000
    let approved = false
    while (Date.now() < end) {
      const poll = await request(BASE, `/api/admin/auth/attempt?attempt=${encodeURIComponent(attemptId)}`)
      if (poll.json?.status === 'approved') {
        approved = true
        break
      }
      assert(poll.status === 200, `attempt 状态 ${poll.status}：${poll.text}`)
      await sleep(500)
    }
    assert(approved, '等待扫码确认超时')
    assert(jar.get('admin_session') === before, '扫码不应改写管理会话')
    const session = await request(BASE, '/api/admin/session')
    assert(session.status === 200, `扫码后管理会话失效（${session.status}）`)
    const status = await request(BASE, '/api/admin/status')
    assert(status.json.status === 'active', `上游状态 ${status.json.status}`)
  })

  await step('管理台状态与模型列表', async () => {
    const status = await request(BASE, '/api/admin/status')
    assert(status.json.status === 'active', `上游状态 ${status.json.status}`)
    assert(status.json.access_expires_at > Date.now(), '访问令牌到期时间异常')
    const models = await request(BASE, '/api/admin/models')
    assert(models.json.models?.[0]?.id === 'mock-large', '模型列表不匹配')
  })

  await step('创建租户并返回完整 Key', async () => {
    const created = await request(BASE, '/api/admin/tenants', {
      method: 'POST',
      body: { name: 'e2e 租户', note: '自动化测试' },
    })
    assert(created.status === 201, `创建状态 ${created.status}：${created.text}`)
    tenantKey = created.json.tenant.key
    assert(/^sk-lap-[A-Za-z0-9_-]{43}$/.test(tenantKey), 'Key 格式不正确')
    const list = await request(BASE, '/api/admin/tenants')
    assert(list.json.tenants.length === 1, '租户列表数量不正确')
  })

  await step('OpenAI 兼容：/v1/models', async () => {
    const openai = await request(BASE, '/v1/models', { headers: { authorization: `Bearer ${tenantKey}` } })
    assert(openai.status === 200, `状态 ${openai.status}`)
    assert(openai.json.object === 'list' && openai.json.data[0].id === 'mock-large', 'OpenAI 模型格式不正确')
    const anthropic = await request(BASE, '/v1/models', {
      headers: { 'x-api-key': tenantKey, 'anthropic-version': '2023-06-01' },
    })
    assert(anthropic.status === 200, `Anthropic 模型状态 ${anthropic.status}`)
    assert(anthropic.json.data?.[0]?.type === 'model', 'Anthropic 模型格式不正确')
  })

  await step('OpenAI 非流式对话', async () => {
    const res = await request(BASE, '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}` },
      body: { model: 'mock-large', messages: [{ role: 'user', content: '你好' }] },
    })
    assert(res.status === 200, `状态 ${res.status}：${res.text}`)
    assert(res.json.choices[0].message.content.includes('mock 回复'), '回复内容不符合预期')
  })

  await step('OpenAI 流式对话（SSE 直通 + usage）', async () => {
    const res = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${tenantKey}` },
      body: JSON.stringify({ model: 'mock-large', stream: true, messages: [{ role: 'user', content: '流式测试' }] }),
    })
    assert(res.status === 200, `状态 ${res.status}`)
    const text = await res.text()
    assert(text.includes('reasoning_content'), '缺少 reasoning_content')
    assert(text.includes('"usage"'), '缺少 usage 统计')
    assert(text.trimEnd().endsWith('data: [DONE]'), '缺少 [DONE] 结束标记')
  })

  await step('模型兜底：未知模型替换为默认模型', async () => {
    const res = await request(BASE, '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}` },
      body: { model: 'does-not-exist', messages: [{ role: 'user', content: '兜底' }] },
    })
    assert(res.status === 200, `状态 ${res.status}：${res.text}`)
  })

  await step('Anthropic 兼容：非流式文本', async () => {
    const res = await request(BASE, '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': tenantKey, 'anthropic-version': '2023-06-01' },
      body: {
        model: 'claude-sonnet-4',
        max_tokens: 128,
        messages: [{ role: 'user', content: '你好' }],
      },
    })
    assert(res.status === 200, `状态 ${res.status}：${res.text}`)
    assert(res.json.type === 'message', 'type 不是 message')
    assert(res.json.model === 'claude-sonnet-4', 'model 未回显客户端请求值')
    assert(res.json.content.some((block) => block.type === 'thinking'), '缺少 thinking 块')
    assert(res.json.content.some((block) => block.type === 'text'), '缺少 text 块')
    assert(res.json.stop_reason === 'end_turn', `stop_reason=${res.json.stop_reason}`)
  })

  await step('Anthropic 兼容：流式事件序列', async () => {
    const res = await fetch(`${BASE}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': tenantKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        max_tokens: 128,
        stream: true,
        messages: [{ role: 'user', content: '流式' }],
      }),
    })
    assert(res.status === 200, `状态 ${res.status}`)
    const text = await res.text()
    const events = parseSSE(text)
    const names = events.map((item) => item.event)
    assert(names[0] === 'message_start' && names[1] === 'ping', `起始事件 ${names.slice(0, 3)}`)
    assert(names.at(-1) === 'message_stop', `结束事件 ${names.at(-1)}`)
    assert(names.includes('content_block_start'), '缺少 content_block_start')
    const deltaTypes = events
      .filter((item) => item.event === 'content_block_delta')
      .map((item) => JSON.parse(item.data).delta.type)
    assert(deltaTypes.includes('thinking_delta'), '缺少 thinking_delta')
    assert(deltaTypes.includes('signature_delta'), '缺少 signature_delta')
    assert(deltaTypes.includes('text_delta'), '缺少 text_delta')
    assert(names.filter((name) => name === 'message_stop').length === 1, 'message_stop 重复')
  })

  await step('Anthropic 兼容：工具调用（流式 tool_use）', async () => {
    const res = await fetch(`${BASE}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': tenantKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        max_tokens: 128,
        stream: true,
        tools: [{ name: 'get_weather', description: '查询天气', input_schema: { type: 'object', properties: { city: { type: 'string' } } } }],
        messages: [{ role: 'user', content: '北京天气' }],
      }),
    })
    assert(res.status === 200, `状态 ${res.status}`)
    const events = parseSSE(await res.text())
    const toolStart = events.find((item) => item.event === 'content_block_start'
      && JSON.parse(item.data).content_block.type === 'tool_use')
    assert(toolStart, '缺少 tool_use 块')
    assert(JSON.parse(toolStart.data).content_block.name === 'get_weather', '工具名不正确')
    const partials = events
      .filter((item) => item.event === 'content_block_delta')
      .map((item) => JSON.parse(item.data))
      .filter((data) => data.delta?.type === 'input_json_delta')
      .map((data) => data.delta.partial_json)
    assert(partials.join('') === '{"city":"示例市"}', `参数分片 ${partials.join('')}`)
    const delta = events.find((item) => item.event === 'message_delta')
    assert(JSON.parse(delta.data).delta.stop_reason === 'tool_use', 'stop_reason 不是 tool_use')
  })

  await step('count_tokens 粗略估算', async () => {
    const res = await request(BASE, '/v1/messages/count_tokens', {
      method: 'POST',
      headers: { 'x-api-key': tenantKey, 'anthropic-version': '2023-06-01' },
      body: { model: 'claude-sonnet-4', messages: [{ role: 'user', content: '统计' }] },
    })
    assert(res.status === 200 && Number.isInteger(res.json.input_tokens) && res.json.input_tokens >= 1, '估算结果异常')
  })

  await step('访问令牌过期后透明续期并重试成功', async () => {
    const before = await request(MOCK_BASE, '/mock/state')
    const expire = await request(MOCK_BASE, '/mock/expire-access', { method: 'POST', body: {} })
    assert(expire.status === 200, '模拟过期失败')
    const res = await request(BASE, '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}` },
      body: { model: 'mock-large', messages: [{ role: 'user', content: '过期重试' }] },
    })
    assert(res.status === 200, `状态 ${res.status}：${res.text}`)
    const after = await request(MOCK_BASE, '/mock/state')
    assert(after.json.refreshCounter > before.json.refreshCounter, '未发生续期')
  })

  await step('租户禁用后立即 401', async () => {
    const list = await request(BASE, '/api/admin/tenants')
    const id = list.json.tenants[0].id
    const patched = await request(BASE, `/api/admin/tenants/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { enabled: false },
    })
    assert(patched.status === 200, `PATCH 状态 ${patched.status}`)
    const denied = await request(BASE, '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}` },
      body: { model: 'mock-large', messages: [{ role: 'user', content: '应被拒绝' }] },
    })
    assert(denied.status === 401, `禁用后状态 ${denied.status}`)
    await request(BASE, `/api/admin/tenants/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { enabled: true },
    })
  })

  await step('管理端请求日志可见', async () => {
    const logs = await request(BASE, '/api/admin/logs?after=0')
    assert(logs.status === 200, `状态 ${logs.status}`)
    assert(logs.json.entries.length >= 5, `日志条数 ${logs.json.entries.length}`)
    assert(logs.json.entries.some((entry) => entry.protocol === 'anthropic'), '缺少 Anthropic 日志')
  })

  await step('state.json 权限为 0600', async () => {
    const info = await stat(join(DATA_DIR, 'state.json'))
    assert((info.mode & 0o777) === 0o600, `模式 ${(info.mode & 0o777).toString(8)}`)
    const raw = JSON.parse(await (await import('node:fs/promises')).readFile(join(DATA_DIR, 'state.json'), 'utf8'))
    assert(raw.upstream?.status === 'active', 'state 中上游状态异常')
    assert(raw.tenants?.length === 1, 'state 中租户数量异常')
  })

  await step('退出登录后管理接口 401', async () => {
    jar.set('admin_session', lastSessionCookie)
    const logout = await request(BASE, '/api/admin/auth/logout', { method: 'POST', body: {} })
    assert(logout.status === 200, `退出状态 ${logout.status}`)
    const after = await request(BASE, '/api/admin/session')
    assert(after.status === 401, `退出后状态 ${after.status}`)
  })

  const failed = results.filter((item) => !item.ok)
  console.log(`\n==== e2e 结果：${results.length - failed.length}/${results.length} 通过 ====`)
  if (failed.length) process.exitCode = 1
}

async function cleanup() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
  await sleep(800)
  for (const child of children) {
    if (!child.killed || child.exitCode === null) {
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
    }
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(async () => {
    await cleanup()
    const failed = results.filter((item) => !item.ok)
    if (failed.length) {
      console.error('\n失败用例：')
      for (const item of failed) console.error(`- ${item.name}: ${item.error?.message}`)
    }
    setTimeout(() => process.exit(process.exitCode || 0), 300)
  })
