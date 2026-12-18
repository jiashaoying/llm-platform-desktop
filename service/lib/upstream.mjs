import { prepareWecomQr, watchWecomQr } from './wecom-qr.mjs'

export class UpstreamError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.name = 'UpstreamError'
    this.code = code
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function createUpstream({ config, store, log = () => {}, fetchImpl = fetch, now = Date.now }) {
  const configured = Boolean(config.upstreamBaseUrl)
  let refreshInFlight = null
  let nextAllowedAt = 0
  let backoffAttempt = 0
  let tickTimer = null
  let modelsCache = { at: 0, models: null }

  function absoluteAuthUrl(url) {
    try {
      return new URL(url, config.upstreamBaseUrl + '/').toString()
    } catch {
      return url
    }
  }

  async function platformRequest(path, {
    method = 'GET',
    body,
    token,
    timeoutMs = config.upstreamTimeoutMs,
    signal,
  } = {}) {
    if (!configured) throw new UpstreamError('not_configured', '未配置上游平台地址')
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    const signals = [AbortSignal.timeout(timeoutMs)]
    if (signal) signals.push(signal)
    try {
      return await fetchImpl(config.upstreamBaseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.any(signals),
      })
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new UpstreamError('network', '请求上游平台超时')
      }
      throw new UpstreamError('network', `无法连接上游平台：${err?.message || err}`)
    }
  }

  async function readErrorMessage(res) {
    try {
      const text = (await res.text()).slice(0, 4096)
      try {
        const parsed = JSON.parse(text)
        const message = parsed?.error?.message || parsed?.error || parsed?.message
        if (typeof message === 'string' && message) return message
      } catch {
        if (text.trim()) return text.trim()
      }
    } catch {
      // ignore unreadable bodies
    }
    return `上游请求失败（HTTP ${res.status}）`
  }

  async function beginTicket() {
    const res = await platformRequest('/api/v1/auth/wecom/ticket', { method: 'POST' })
    if (!res.ok) throw new UpstreamError('http', `申请扫码登录失败（HTTP ${res.status}）`)
    const body = await res.json().catch(() => null)
    if (!body || typeof body.ticket !== 'string' || !body.ticket
      || typeof body.auth_url !== 'string' || !body.auth_url) {
      throw new UpstreamError('invalid_response', '上游未返回有效的扫码登录信息')
    }
    return {
      ticket: body.ticket,
      authUrl: absoluteAuthUrl(body.auth_url),
      expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 180,
    }
  }

  function sessionFrom(body) {
    if (!body || typeof body.access_token !== 'string' || !body.access_token) return null
    if (typeof body.refresh_token !== 'string' || !body.refresh_token) return null
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 7200,
      user: {
        id: Number(body.user?.id) || 0,
        username: String(body.user?.username || ''),
        nickname: String(body.user?.nickname || ''),
      },
    }
  }

  async function pollTicket(ticket) {
    const res = await platformRequest(`/api/v1/auth/wecom/status?ticket=${encodeURIComponent(ticket)}`)
    const body = await res.json().catch(() => null)
    if (body?.status === 'pending') return { status: 'pending' }
    if (body?.status === 'approved') {
      const session = sessionFrom(body)
      if (!session) throw new UpstreamError('invalid_response', '上游登录响应缺少令牌')
      return { status: 'approved', session }
    }
    return {
      status: 'expired',
      error: typeof body?.error === 'string' && body.error ? body.error : `扫码登录已失效（HTTP ${res.status}）`,
    }
  }

  async function prepareEmbeddedScan({ authUrl } = {}) {
    try {
      return await prepareWecomQr({
        authUrl,
        upstreamBaseUrl: config.upstreamBaseUrl,
        fetchImpl,
        timeoutMs: Math.min(config.upstreamTimeoutMs, 15_000),
      })
    } catch (err) {
      throw new UpstreamError('wecom_qr', err?.message || '获取企业微信二维码失败')
    }
  }

  async function watchEmbeddedScan(scan, { ticket, deadline, signal } = {}) {
    const outcome = await watchWecomQr({
      scan,
      deadline,
      fetchImpl,
      signal,
      now,
    })
    if (outcome.status !== 'approved') return outcome

    const res = await platformRequest('/api/v1/auth/wecom/complete', {
      method: 'POST',
      body: { ticket, code: outcome.code },
    })
    if (!res.ok) {
      return { status: 'error', error: await readErrorMessage(res) }
    }
    const body = await res.json().catch(() => null)
    const session = sessionFrom(body)
    if (!session) return { status: 'error', error: '上游完成登录响应缺少令牌' }
    return { status: 'approved', session }
  }

  async function establishSession(session, { source = 'scan' } = {}) {
    const at = now()
    await store.mutate((state) => {
      state.upstream = {
        status: 'active',
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
        access_expires_at: at + session.expiresIn * 1000,
        refresh_expires_at: at + config.refreshTtlMs,
        refresh_expires_is_estimate: true,
        user: session.user,
        obtained_at: at,
        last_refresh_at: at,
        last_refresh_error: null,
      }
    }, { flush: true })
    nextAllowedAt = 0
    backoffAttempt = 0
    log(`上游会话已建立（${source}，用户 ${session.user.username || session.user.id}）`)
  }

  async function disconnect() {
    await store.mutate((state) => {
      state.upstream = null
    }, { flush: true })
    modelsCache = { at: 0, models: null }
    nextAllowedAt = 0
    backoffAttempt = 0
    log('上游连接已断开，本地令牌已清除')
  }

  function refreshNow(reason = 'manual') {
    if (!configured) return Promise.reject(new UpstreamError('not_configured', '未配置上游平台地址'))
    if (!refreshInFlight) {
      refreshInFlight = performRefresh(reason).finally(() => {
        refreshInFlight = null
      })
    }
    return refreshInFlight
  }

  async function performRefresh(reason) {
    const current = store.get().upstream
    if (!current || !current.refresh_token) {
      throw new UpstreamError('needs_login', '尚未登录上游平台，请先扫码登录')
    }
    const usedRefreshToken = current.refresh_token

    let res
    try {
      res = await platformRequest('/api/v1/auth/refresh', {
        method: 'POST',
        body: { refresh_token: usedRefreshToken },
      })
    } catch (err) {
      recordRefreshError(err.message)
      throw err
    }

    if (res.status === 401) {
      await store.mutate((state) => {
        if (!state.upstream || state.upstream.refresh_token !== usedRefreshToken) return
        state.upstream = {
          ...state.upstream,
          status: 'needs_login',
          access_token: '',
          refresh_token: '',
          access_expires_at: 0,
          last_refresh_error: { at: now(), message: '续期凭证已失效，需要重新扫码登录' },
        }
      }, { flush: true })
      throw new UpstreamError('needs_login', '上游会话已失效，需要重新扫码登录')
    }

    if (!res.ok) {
      const message = await readErrorMessage(res)
      recordRefreshError(message)
      throw new UpstreamError('refresh_failed', message)
    }

    const body = await res.json().catch(() => null)
    const session = sessionFrom(body)
    if (!session) {
      recordRefreshError('续期响应缺少令牌')
      throw new UpstreamError('invalid_response', '上游续期响应缺少令牌')
    }

    const at = now()
    let applied = false
    await store.mutate((state) => {
      if (!state.upstream || state.upstream.refresh_token !== usedRefreshToken) return
      applied = true
      state.upstream = {
        ...state.upstream,
        status: 'active',
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
        access_expires_at: at + session.expiresIn * 1000,
        refresh_expires_at: at + config.refreshTtlMs,
        refresh_expires_is_estimate: true,
        last_refresh_at: at,
        last_refresh_error: null,
      }
    }, { flush: true })

    if (applied) {
      backoffAttempt = 0
      nextAllowedAt = 0
      log(`上游令牌已自动续期（${reason}）`)
    } else {
      log('续期结果已过期（期间会话被重新建立），已丢弃')
    }
  }

  function recordRefreshError(message) {
    backoffAttempt += 1
    const delay = Math.min(30_000 * (2 ** Math.max(0, backoffAttempt - 1)), config.refreshBackoffMaxMs)
    nextAllowedAt = now() + delay
    store.mutate((state) => {
      if (state.upstream) state.upstream.last_refresh_error = { at: now(), message }
    }, { flush: true }).catch(() => {})
    log(`上游续期失败（${message}），${Math.round(delay / 1000)}s 后重试`)
  }

  async function requireAccessToken(reason = 'relay') {
    if (!configured) throw new UpstreamError('not_configured', '未配置上游平台地址')
    const snapshot = store.get().upstream
    if (!snapshot || snapshot.status === 'needs_login' || !snapshot.access_token) {
      throw new UpstreamError('needs_login', '上游会话未建立或已失效，请管理员扫码登录')
    }
    const remaining = snapshot.access_expires_at - now()
    if (remaining <= 30_000) {
      try {
        await refreshNow(reason)
      } catch (err) {
        const fresh = store.get().upstream
        const usable = fresh && fresh.status === 'active' && fresh.access_token
          && fresh.access_expires_at > now()
        if (!usable) throw err
      }
    }
    const token = store.get().upstream?.access_token
    if (!token) throw new UpstreamError('needs_login', '上游会话未建立或已失效，请管理员扫码登录')
    return token
  }

  function tickOnce() {
    const snapshot = store.get().upstream
    if (!configured || !snapshot || snapshot.status !== 'active' || !snapshot.refresh_token) return
    if (now() < nextAllowedAt) return
    if (snapshot.access_expires_at - now() <= config.refreshSkewMs) {
      refreshNow('timer').catch((err) => log(`自动续期失败：${err.message}`))
    }
  }

  function start() {
    if (tickTimer) return
    tickTimer = setInterval(tickOnce, config.refreshTickMs)
    if (typeof tickTimer.unref === 'function') tickTimer.unref()
    const snapshot = store.get().upstream
    if (snapshot?.status === 'active' && snapshot.access_expires_at - now() <= config.refreshSkewMs) {
      setTimeout(() => {
        refreshNow('startup').catch((err) => log(`启动续期失败：${err.message}`))
      }, 500).unref?.()
    }
  }

  function stop() {
    if (tickTimer) {
      clearInterval(tickTimer)
      tickTimer = null
    }
  }

  async function listModels({ force = false } = {}) {
    if (!force && modelsCache.models && now() - modelsCache.at < config.modelsCacheMs) {
      return modelsCache.models
    }
    let token = await requireAccessToken('models')
    let res = await platformRequest('/api/v1/agent/models', { token })
    if (res.status === 401) {
      await refreshNow('models-401')
      token = store.get().upstream?.access_token
      if (!token) throw new UpstreamError('needs_login', '上游会话已失效')
      res = await platformRequest('/api/v1/agent/models', { token })
    }
    if (!res.ok) throw new UpstreamError('http', `获取模型列表失败（HTTP ${res.status}）`)
    const body = await res.json().catch(() => null)
    const list = Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : []
    const models = list
      .map((item) => ({
        id: String(item.modelId ?? item.id ?? ''),
        name: String(item.modelName ?? item.modelId ?? item.id ?? ''),
        provider: String(item.provider ?? ''),
        raw: item,
      }))
      .filter((item) => item.id)
    modelsCache = { at: now(), models }
    return models
  }

  async function defaultModel() {
    if (config.defaultModel) return config.defaultModel
    try {
      const models = await listModels()
      return models[0]?.id || ''
    } catch {
      return ''
    }
  }

  async function requestWithAuth(path, reason) {
    let token = await requireAccessToken(reason)
    let res = await platformRequest(path, { token })
    if (res.status === 401) {
      await refreshNow(`${reason}-401`)
      token = store.get().upstream?.access_token
      if (!token) throw new UpstreamError('needs_login', '上游会话已失效')
      res = await platformRequest(path, { token })
    }
    return res
  }

  async function fetchProfile() {
    const res = await requestWithAuth('/api/v1/auth/me', 'profile')
    if (!res.ok) throw new UpstreamError('http', `获取用户信息失败（HTTP ${res.status}）`)
    const body = await res.json().catch(() => null)
    return {
      id: Number(body?.id) || 0,
      username: String(body?.username || ''),
      nickname: String(body?.nickname || ''),
      alias: String(body?.alias || ''),
      position: String(body?.position || ''),
      role: String(body?.role || ''),
      org_id: Number(body?.org_id) || 0,
    }
  }

  async function fetchQuota() {
    const res = await requestWithAuth('/api/v1/agent/quota', 'quota')
    if (!res.ok) throw new UpstreamError('http', `获取额度信息失败（HTTP ${res.status}）`)
    const body = await res.json().catch(() => null)
    return {
      plan_name: String(body?.plan_name || ''),
      subscription_status: String(body?.subscription_status || ''),
      has_paid_credits: body?.has_paid_credits === true,
      credits_limit: Number(body?.credits_limit) || 0,
      credits_used: Number(body?.credits_used) || 0,
      credits_remaining: Number(body?.credits_remaining) || 0,
    }
  }

  function statusSnapshot() {
    const snapshot = store.get().upstream
    const refreshError = snapshot?.last_refresh_error
    return {
      configured,
      status: !configured
        ? 'not_configured'
        : snapshot?.status === 'active' || snapshot?.status === 'needs_login'
          ? snapshot.status
          : 'none',
      user: snapshot?.user ?? null,
      obtained_at: snapshot?.obtained_at ?? null,
      last_refresh_at: snapshot?.last_refresh_at ?? null,
      access_expires_at: snapshot?.access_expires_at ?? null,
      refresh_expires_at: snapshot?.refresh_expires_at ?? null,
      refresh_expires_is_estimate: Boolean(snapshot?.refresh_expires_is_estimate),
      // 状态文件内部保留 { at, message }，对管理接口只暴露可渲染的错误文案
      last_refresh_error: typeof refreshError === 'string'
        ? refreshError
        : refreshError?.message ?? null,
      refreshing: Boolean(refreshInFlight),
      next_allowed_at: nextAllowedAt || null,
    }
  }

  return {
    configured,
    beginTicket,
    pollTicket,
    prepareEmbeddedScan,
    watchEmbeddedScan,
    establishSession,
    disconnect,
    refreshNow,
    requireAccessToken,
    tickOnce,
    start,
    stop,
    listModels,
    fetchProfile,
    fetchQuota,
    defaultModel,
    statusSnapshot,
    _debug: () => ({ nextAllowedAt, backoffAttempt, refreshInFlight }),
  }
}
