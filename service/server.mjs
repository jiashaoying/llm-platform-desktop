#!/usr/bin/env node
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from './lib/config.mjs'
import { createStore } from './lib/store.mjs'
import { createLogBus } from './lib/logbus.mjs'
import { createUpstream } from './lib/upstream.mjs'
import { createAdminAuth } from './lib/admin-auth.mjs'
import { createRelay } from './lib/relay-openai.mjs'
import { createTenant, rotateTenantKey, findTenantByKey, touchTenant } from './lib/tenants.mjs'
import {
  BodyTooLargeError,
  clearCookie,
  parseCookies,
  readBody,
  sameOrigin,
  sendJson,
  serializeCookie,
  serveStatic,
} from './lib/http-util.mjs'

const startedAt = Date.now()
const config = loadConfig()

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`)
}

const store = await createStore({
  file: join(config.dataDir, 'state.json'),
  log,
})
const logbus = createLogBus({ capacity: 500 })
const upstream = createUpstream({ config, store, log })
const adminAuth = createAdminAuth({ config, store, upstream, log })
const relay = createRelay({ config, upstream, log })

const ADMIN_BODY_LIMIT = 1024 * 1024

function clientIp(req) {
  return req.socket?.remoteAddress || ''
}

function isLoopback(req) {
  const ip = clientIp(req).replace(/^::ffff:/, '')
  return ip === '127.0.0.1' || ip === '::1'
}

function lanUrls() {
  const urls = []
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${config.port}`)
    }
  }
  return urls
}

function requireAdmin(req, res) {
  const session = adminAuth.verify(req.headers.cookie)
  if (!session) {
    sendJson(res, 401, { error: '未登录或登录已过期' })
    return null
  }
  return session
}

function checkCsrf(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true
  if (!sameOrigin(req)) return false
  const type = String(req.headers['content-type'] || '')
  return type.includes('application/json')
}

function drain(req) {
  try {
    req.resume()
  } catch {
    // ignore
  }
}

function requireTenant(req) {
  const auth = String(req.headers.authorization || '')
  let key = ''
  if (auth.toLowerCase().startsWith('bearer ')) key = auth.slice(7).trim()
  else if (typeof req.headers['x-api-key'] === 'string') key = req.headers['x-api-key'].trim()
  const tenant = findTenantByKey(store.get(), key)
  if (!tenant) return null
  touchTenant(tenant)
  store.touch()
  return tenant
}

function sendTenantError(res, anthropic) {
  if (anthropic) {
    sendJson(res, 401, {
      type: 'error',
      error: { type: 'authentication_error', message: '无效的 API Key' },
    })
    return
  }
  sendJson(res, 401, {
    error: { message: '无效的 API Key', type: 'invalid_request_error', code: 'invalid_api_key' },
  })
}

function adminTenantView(tenant) {
  return {
    id: tenant.id,
    name: tenant.name,
    note: tenant.note,
    key: tenant.key,
    key_prefix: tenant.key_prefix,
    enabled: tenant.enabled,
    created_at: tenant.created_at,
    last_used_at: tenant.last_used_at,
    request_count: tenant.request_count,
  }
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  `frame-src 'self' ${config.ssoFrameOrigin}${config.upstreamOrigin ? ' ' + config.upstreamOrigin : ''}`,
  "font-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

function applyCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key, anthropic-version, anthropic-beta')
  res.setHeader('Access-Control-Max-Age', '86400')
}

const V1_ALIASES = new Map([
  ['/models', '/v1/models'],
  ['/chat/completions', '/v1/chat/completions'],
  ['/messages', '/v1/messages'],
  ['/messages/count_tokens', '/v1/messages/count_tokens'],
])

const KNOWN_STATIC = new Set(['/', '/index.html', '/app.js', '/style.css', '/favicon.svg'])

async function handleAdmin(req, res, url) {
  const { pathname } = url

  if (pathname === '/api/admin/auth/state' && req.method === 'GET') {
    sendJson(res, 200, {
      setup_required: adminAuth.needsSetup(),
      authenticated: Boolean(adminAuth.verify(req.headers.cookie)),
    })
    return
  }

  // 首次初始化只允许本机操作，避免局域网内被他人抢先创建管理员账号
  if (pathname === '/api/admin/auth/setup' && req.method === 'POST' && !isLoopback(req)) {
    drain(req)
    sendJson(res, 403, { error: '请在运行中转服务的本机上完成管理员账号初始化' })
    return
  }

  // 管理后台账号密码登录：与企业微信扫码（上游连接）是两套独立的验证体系
  if ((pathname === '/api/admin/auth/login' || pathname === '/api/admin/auth/setup') && req.method === 'POST') {
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    let body
    try {
      body = await readBody(req, 4096)
    } catch (err) {
      drain(req)
      sendJson(res, err instanceof BodyTooLargeError ? 413 : 400, { error: err.message })
      return
    }
    let parsed
    try {
      parsed = body.length ? JSON.parse(body.toString('utf8')) : {}
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return
    }
    try {
      const outcome = pathname === '/api/admin/auth/setup'
        ? await adminAuth.setup({ username: parsed.username, password: parsed.password })
        : await adminAuth.login({
          username: parsed.username,
          password: parsed.password,
          ip: clientIp(req),
        })
      res.setHeader('Set-Cookie', serializeCookie('admin_session', outcome.token, {
        maxAge: Math.floor(config.adminSessionTtlMs / 1000),
        secure: config.cookieSecure,
      }))
      sendJson(res, 200, { user: outcome.user, expires_at: outcome.expiresAt })
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message })
    }
    return
  }

  if (pathname === '/api/admin/auth/password' && req.method === 'POST') {
    const session = requireAdmin(req, res)
    if (!session) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    let body
    try {
      body = await readBody(req, 4096)
    } catch (err) {
      drain(req)
      sendJson(res, err instanceof BodyTooLargeError ? 413 : 400, { error: err.message })
      return
    }
    let parsed
    try {
      parsed = body.length ? JSON.parse(body.toString('utf8')) : {}
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return
    }
    try {
      await adminAuth.changePassword({
        session,
        currentPassword: parsed.current_password,
        nextPassword: parsed.new_password,
      })
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message })
    }
    return
  }

  // 扫码连接上游需要先登录管理后台，但扫码结果只影响上游令牌，不再签发管理会话
  if (pathname === '/api/admin/auth/begin' && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    let body
    try {
      body = await readBody(req, 4096)
    } catch (err) {
      drain(req)
      sendJson(res, err instanceof BodyTooLargeError ? 413 : 400, { error: err.message })
      return
    }
    let parsed = {}
    try {
      parsed = body.length ? JSON.parse(body.toString('utf8')) : {}
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return
    }
    try {
      const result = await adminAuth.begin({ ip: clientIp(req), mode: parsed.mode })
      res.setHeader('Set-Cookie', serializeCookie('admin_bind', result.bindToken, {
        maxAge: 1800,
        cookiePath: '/api/admin/auth',
        secure: config.cookieSecure,
      }))
      const payload = {
        attempt_id: result.attemptId,
        auth_url: result.authUrl,
        expires_in: result.expiresIn,
        mode: result.mode,
      }
      if (result.qrDataUrl) payload.qr_data_url = result.qrDataUrl
      sendJson(res, 200, payload)
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message })
    }
    return
  }

  if (pathname === '/api/admin/auth/attempt' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    const attemptId = url.searchParams.get('attempt') || ''
    const bindToken = parseCookies(req.headers.cookie || '').admin_bind || ''
    try {
      const result = await adminAuth.poll({ attemptId, bindToken })
      if (result.status === 'approved' || result.status === 'expired' || result.status === 'error') {
        res.setHeader('Set-Cookie', clearCookie('admin_bind', '/api/admin/auth'))
      }
      sendJson(res, 200, { status: result.status, user: result.user ?? null, error: result.error ?? null })
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message })
    }
    return
  }

  if (pathname === '/api/admin/session' && req.method === 'GET') {
    const session = requireAdmin(req, res)
    if (!session) return
    sendJson(res, 200, {
      user: session.user,
      expires_at: session.expires_at,
      instance_id: store.get().meta.instance_id,
    })
    return
  }

  if (pathname === '/api/admin/auth/logout' && req.method === 'POST') {
    const session = requireAdmin(req, res)
    if (!session) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    try {
      await readBody(req, 4096)
    } catch {
      drain(req)
    }
    await adminAuth.logout(session)
    res.setHeader('Set-Cookie', clearCookie('admin_session'))
    sendJson(res, 200, { ok: true })
    return
  }

  if (pathname === '/api/admin/status' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    sendJson(res, 200, {
      ...upstream.statusSnapshot(),
      version: config.version,
      instance_id: store.get().meta.instance_id,
      lan_urls: lanUrls(),
      tenant_count: store.get().tenants.length,
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      started_at: startedAt,
    })
    return
  }

  if (pathname === '/api/admin/renew' && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    try {
      await readBody(req, 4096)
    } catch {
      drain(req)
    }
    try {
      await upstream.refreshNow('manual')
      sendJson(res, 200, { ok: true, status: upstream.statusSnapshot() })
    } catch (err) {
      sendJson(res, err.code === 'needs_login' ? 409 : 502, {
        error: err.message,
        status: upstream.statusSnapshot(),
      })
    }
    return
  }

  if (pathname === '/api/admin/upstream/disconnect' && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    try {
      await readBody(req, 4096)
    } catch {
      drain(req)
    }
    await upstream.disconnect()
    sendJson(res, 200, { ok: true, status: upstream.statusSnapshot() })
    return
  }

  if (pathname === '/api/admin/upstream/account' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    const results = await Promise.allSettled([upstream.fetchProfile(), upstream.fetchQuota()])
    const profile = results[0].status === 'fulfilled' ? results[0].value : null
    const quota = results[1].status === 'fulfilled' ? results[1].value : null
    if (!profile && !quota) {
      const reason = results[0].reason || results[1].reason
      sendJson(res, 502, { error: reason?.message || '获取上游账户信息失败' })
      return
    }
    sendJson(res, 200, { profile, quota })
    return
  }

  if (pathname === '/api/admin/models' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    try {
      const models = await upstream.listModels()
      sendJson(res, 200, {
        models: models.map((model) => ({ id: model.id, name: model.name, provider: model.provider })),
      })
    } catch (err) {
      sendJson(res, 502, { error: err.message })
    }
    return
  }

  if (pathname === '/api/admin/logs' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    const after = Number.parseInt(url.searchParams.get('after') || '0', 10) || 0
    sendJson(res, 200, logbus.list({ after, limit: 200 }))
    return
  }

  if (pathname === '/api/admin/logs/clear' && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    drain(req)
    sendJson(res, 200, { ok: true, ...logbus.clear() })
    return
  }

  if (pathname === '/api/admin/tenants' && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    sendJson(res, 200, { tenants: store.get().tenants.map(adminTenantView) })
    return
  }

  if (pathname === '/api/admin/tenants' && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    let body
    try {
      body = await readBody(req, ADMIN_BODY_LIMIT)
    } catch (err) {
      drain(req)
      sendJson(res, err instanceof BodyTooLargeError ? 413 : 400, { error: err.message })
      return
    }
    let parsed
    try {
      parsed = body.length ? JSON.parse(body.toString('utf8')) : {}
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return
    }
    const name = String(parsed.name || '').trim().slice(0, 64)
    if (!name) {
      sendJson(res, 400, { error: '租户名称不能为空' })
      return
    }
    const note = String(parsed.note || '').trim().slice(0, 200)
    let tenant
    await store.mutate((state) => {
      tenant = createTenant(state, { name, note })
    }, { flush: true })
    sendJson(res, 201, { tenant: adminTenantView(tenant) })
    return
  }

  const rotateMatch = pathname.match(/^\/api\/admin\/tenants\/([^/]+)\/rotate$/)
  if (rotateMatch && req.method === 'POST') {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    drain(req)
    const id = decodeURIComponent(rotateMatch[1])
    const tenant = store.get().tenants.find((item) => item.id === id)
    if (!tenant) {
      sendJson(res, 404, { error: '租户不存在' })
      return
    }
    await store.mutate(() => {
      rotateTenantKey(tenant)
    }, { flush: true })
    sendJson(res, 200, { tenant: adminTenantView(tenant) })
    return
  }

  // 单一租户详情：只读，需在下面的 CSRF 校验分支之前处理
  const tenantDetailMatch = pathname.match(/^\/api\/admin\/tenants\/([^/]+)$/)
  if (tenantDetailMatch && req.method === 'GET') {
    if (!requireAdmin(req, res)) return
    const id = decodeURIComponent(tenantDetailMatch[1])
    const tenant = store.get().tenants.find((item) => item.id === id)
    if (!tenant) {
      sendJson(res, 404, { error: '租户不存在' })
      return
    }
    sendJson(res, 200, { tenant: adminTenantView(tenant), stats: logbus.summarize(id) })
    return
  }

  const tenantMatch = pathname.match(/^\/api\/admin\/tenants\/([^/]+)$/)
  if (tenantMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
    if (!requireAdmin(req, res)) return
    if (!checkCsrf(req)) {
      drain(req)
      sendJson(res, 403, { error: '来源校验失败' })
      return
    }
    const id = decodeURIComponent(tenantMatch[1])
    const tenant = store.get().tenants.find((item) => item.id === id)
    if (!tenant) {
      drain(req)
      sendJson(res, 404, { error: '租户不存在' })
      return
    }
    if (req.method === 'DELETE') {
      drain(req)
      await store.mutate((state) => {
        state.tenants = state.tenants.filter((item) => item.id !== id)
      }, { flush: true })
      sendJson(res, 200, { ok: true })
      return
    }
    let body
    try {
      body = await readBody(req, ADMIN_BODY_LIMIT)
    } catch (err) {
      drain(req)
      sendJson(res, err instanceof BodyTooLargeError ? 413 : 400, { error: err.message })
      return
    }
    let parsed
    try {
      parsed = body.length ? JSON.parse(body.toString('utf8')) : {}
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return
    }
    await store.mutate(() => {
      if (parsed.name !== undefined) {
        const name = String(parsed.name).trim().slice(0, 64)
        if (name) tenant.name = name
      }
      if (parsed.note !== undefined) tenant.note = String(parsed.note).trim().slice(0, 200)
      if (parsed.enabled !== undefined) tenant.enabled = Boolean(parsed.enabled)
    }, { flush: true })
    sendJson(res, 200, { tenant: adminTenantView(tenant) })
    return
  }

  sendJson(res, 404, { error: 'Not found' })
}

function logRelayInfo(tenant, info) {
  logbus.add({
    tenant: tenant.name,
    tenant_id: tenant.id,
    protocol: info.protocol,
    endpoint: info.endpoint,
    model: info.model,
    stream: info.stream,
    status: info.status,
    duration_ms: info.duration_ms,
    usage: info.usage,
    error: info.error || null,
    model_fallback: Boolean(info.model_fallback),
  })
  const usage = info.usage ? ` tokens=${info.usage.input ?? '?'}/${info.usage.output ?? '?'}` : ''
  const err = info.error ? ` err=${info.error}` : ''
  const sent = info.sent_bytes ? ` sent=${info.sent_bytes}B` : ''
  const early = info.finished_before_close ? ' finished-before-close' : ''
  const rejected = info.usage_unsupported ? ' stream-options-unsupported' : ''
  const missing = info.usage_missing ? ` usage-missing raw=${info.usage_raw || '(no-usage-chunk)'}` : ''
  log(`relay ${tenant.name} ${info.endpoint} model=${info.model || '-'} status=${info.status} ${info.duration_ms}ms${usage}${sent}${err}${early}${rejected}${missing}`)
}

async function handleV1(req, res, url, routePath) {
  const { pathname } = url

  if (routePath === '/v1/models' && (req.method === 'GET' || req.method === 'HEAD')) {
    const anthropic = Boolean(req.headers['anthropic-version'])
      || (typeof req.headers['x-api-key'] === 'string' && !req.headers.authorization)
    const tenant = requireTenant(req)
    if (!tenant) {
      sendTenantError(res, anthropic)
      return
    }
    await relay.handleModels({ res, anthropic })
    return
  }

  if (routePath === '/v1/messages/count_tokens' && req.method === 'POST') {
    const tenant = requireTenant(req)
    if (!tenant) {
      drain(req)
      sendTenantError(res, true)
      return
    }
    let rawBody
    try {
      rawBody = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      drain(req)
      sendJson(res, 413, { type: 'error', error: { type: 'request_too_large', message: err.message } })
      return
    }
    relay.handleCountTokens({ res, rawBody })
    return
  }

  if (routePath === '/v1/messages' && req.method === 'POST') {
    const tenant = requireTenant(req)
    if (!tenant) {
      drain(req)
      sendTenantError(res, true)
      return
    }
    let rawBody
    try {
      rawBody = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      drain(req)
      sendJson(res, 413, { type: 'error', error: { type: 'request_too_large', message: err.message } })
      return
    }
    const t0 = Date.now()
    const info = await relay.handleMessages({ req, res, rawBody })
    info.duration_ms = Date.now() - t0
    logRelayInfo(tenant, info)
    return
  }

  if (routePath === '/v1/chat/completions' && req.method === 'POST') {
    const tenant = requireTenant(req)
    if (!tenant) {
      drain(req)
      sendTenantError(res, false)
      return
    }
    let rawBody
    try {
      rawBody = await readBody(req, config.maxBodyBytes)
    } catch (err) {
      drain(req)
      sendJson(res, 413, {
        error: { message: err.message, type: 'invalid_request_error', code: 'request_too_large' },
      })
      return
    }
    const t0 = Date.now()
    const info = await relay.handleChat({ req, res, rawBody })
    info.duration_ms = Date.now() - t0
    logRelayInfo(tenant, info)
    return
  }

  log(`未知的 /v1 请求：${req.method} ${url.pathname}`)
  sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } })
}

function handleHealth(req, res) {
  const snapshot = upstream.statusSnapshot()
  sendJson(res, 200, {
    ok: true,
    uptime_s: Math.round((Date.now() - startedAt) / 1000),
    upstream: {
      configured: snapshot.configured,
      status: snapshot.status,
      access_expires_at: snapshot.access_expires_at,
    },
  })
}

const server = createServer(async (req, res) => {
  const started = Date.now()
  res.setHeader('X-Content-Type-Options', 'nosniff')
  let url
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  } catch {
    drain(req)
    sendJson(res, 400, { error: 'Bad request' })
    return
  }
  const { pathname } = url
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const routePath = normalizedPath.startsWith('/v1/') ? normalizedPath : V1_ALIASES.get(normalizedPath)

  const isQuietRoute = normalizedPath === '/healthz' || normalizedPath.startsWith('/api/admin/')
  if (!routePath && !isQuietRoute) {
    const isRead = req.method === 'GET' || req.method === 'HEAD'
    if (!(isRead && KNOWN_STATIC.has(normalizedPath))) {
      log(`请求 ${req.method} ${pathname} host=${req.headers.host || '-'}`)
    }
  }

  try {
    if (config.enableCors && (pathname.startsWith('/v1/') || V1_ALIASES.has(normalizedPath))) {
      applyCors(req, res)
      if (req.method === 'OPTIONS') {
        drain(req)
        res.writeHead(204)
        res.end()
        return
      }
    }

    if (pathname === '/healthz' && req.method === 'GET') {
      handleHealth(req, res)
      return
    }

    if (routePath) {
      await handleV1(req, res, url, routePath)
      return
    }

    if (pathname.startsWith('/api/admin/')) {
      await handleAdmin(req, res, url)
      return
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(res, join(config.rootDir, 'public'), pathname, {
        'Content-Security-Policy': CSP,
        'Referrer-Policy': 'no-referrer',
      })
      return
    }

    drain(req)
    sendJson(res, 404, { error: 'Not found' })
  } catch (err) {
    const duration = Date.now() - started
    if (res.headersSent) {
      log(`未捕获错误（响应已开始，${duration}ms）：${err.message}`)
      res.destroy()
      return
    }
    log(`请求处理失败 ${req.method} ${pathname}：${err.stack || err.message}`)
    sendJson(res, 500, { error: '服务器内部错误' })
  }
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log(`端口 ${config.port} 已被占用，请先停止旧进程（./stop.sh）或修改 .env 中的 PORT`)
    process.exit(1)
  }
  log(`HTTP 服务错误：${err.stack || err.message}`)
  process.exit(1)
})

server.listen(config.port, config.host, () => {
  log(`大模型服务中转站 v${config.version} 已启动：http://${config.host}:${config.port}`)
  log(`上游配置：${upstream.configured ? '已配置' : '未配置（企业微信扫码连接不可用）'}`)
  log('管理后台登录方式：账号 + 密码（与企业微信扫码相互独立）')
  if (config.host === '0.0.0.0') {
    for (const item of lanUrls()) log(`局域网访问：${item}`)
    log('警告：当前以明文 HTTP 监听 0.0.0.0，仅建议在可信局域网使用；详见 README 安全说明')
  }
  const snapshot = upstream.statusSnapshot()
  if (snapshot.configured && snapshot.status === 'active') {
    log(`上游会话有效（用户 ${snapshot.user?.username || snapshot.user?.id || '-'}，访问令牌到期 ${new Date(snapshot.access_expires_at || 0).toISOString()}）`)
  } else if (snapshot.configured) {
    log('上游尚未连接，请在管理后台使用企业微信扫码连接上游平台')
  }
  upstream.start()
  adminAuth.start()
})

const touchFlushTimer = setInterval(() => {
  store.flushIfDirty().catch((err) => log(`state 节流落盘失败：${err.message}`))
}, 60_000)
touchFlushTimer.unref()

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  log(`收到 ${signal}，正在退出…`)
  clearInterval(touchFlushTimer)
  upstream.stop()
  adminAuth.stop()
  server.close()
  setTimeout(() => {
    server.closeAllConnections?.()
  }, 2000).unref()
  try {
    await store.flush()
  } catch (err) {
    log(`退出前落盘失败：${err.message}`)
  }
  setTimeout(() => process.exit(0), 2500).unref()
}

process.on('SIGINT', () => { void shutdown('SIGINT') })
process.on('SIGTERM', () => { void shutdown('SIGTERM') })
process.on('unhandledRejection', (err) => {
  log(`未处理的 Promise 拒绝：${err?.stack || err}`)
})
