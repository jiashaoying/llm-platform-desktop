import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { parseCookies } from './http-util.mjs'
import { safeEqualHex, sha256Hex } from './tenants.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const scryptAsync = promisify(scrypt)

const SCRYPT_KEYLEN = 64
const USERNAME_PATTERN = /^[A-Za-z0-9_.@-]{3,32}$/
const PASSWORD_MIN = 8
const PASSWORD_MAX = 128

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

const b64url = (bytes) => randomBytes(bytes).toString('base64url')

function normalizeUsername(raw) {
  return String(raw ?? '').trim()
}

function assertUsername(name) {
  if (!USERNAME_PATTERN.test(name)) {
    throw httpError(400, '账号需为 3-32 位字母、数字或 _ . @ - 字符')
  }
}

function assertPassword(password) {
  const text = String(password ?? '')
  if (text.length < PASSWORD_MIN) throw httpError(400, `密码至少 ${PASSWORD_MIN} 位`)
  if (text.length > PASSWORD_MAX) throw httpError(400, `密码不能超过 ${PASSWORD_MAX} 位`)
}

async function derive(password, salt) {
  const key = await scryptAsync(String(password), salt, SCRYPT_KEYLEN)
  return key.toString('hex')
}

async function matchesPassword(password, credential) {
  if (!credential?.salt || !credential.hash) return false
  const expected = Buffer.from(credential.hash, 'hex')
  const actual = await derive(password, credential.salt)
  const actualBuf = Buffer.from(actual, 'hex')
  if (expected.length !== actualBuf.length) return false
  return timingSafeEqual(expected, actualBuf)
}

function sessionUser(username) {
  return { id: 0, username, nickname: username }
}

export function createAdminAuth({ config, store, upstream, log = () => {}, now = Date.now }) {
  const attempts = new Map()
  const scanRate = new Map()
  const loginRate = new Map()
  let cleanupTimer = null

  function rateLimited(bucket, ip) {
    const list = (bucket.get(ip) || []).filter((t) => now() - t < 60_000)
    if (list.length >= 5) {
      bucket.set(ip, list)
      return true
    }
    list.push(now())
    bucket.set(ip, list)
    return false
  }

  function prune() {
    const at = now()
    for (const [id, attempt] of attempts) {
      const stale = attempt.status !== 'pending'
        ? at - attempt.createdAt > 15 * 60_000
        : at > attempt.expiresAt + 60_000
      if (stale) {
        if (attempt.timer) clearTimeout(attempt.timer)
        if (attempt.abort) attempt.abort.abort()
        attempts.delete(id)
      }
    }
    for (const bucket of [scanRate, loginRate]) {
      for (const [ip, list] of bucket) {
        const fresh = list.filter((t) => at - t < 60_000)
        if (fresh.length) bucket.set(ip, fresh)
        else bucket.delete(ip)
      }
    }
    store.mutate((state) => {
      state.admin.sessions = state.admin.sessions.filter((s) => s.expires_at > at)
    }, { lazy: true })
  }

  function start() {
    if (cleanupTimer) return
    cleanupTimer = setInterval(prune, 60_000)
    if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref()
  }

  function stop() {
    if (cleanupTimer) {
      clearInterval(cleanupTimer)
      cleanupTimer = null
    }
  }

  function credential() {
    return store.get().admin.credential || null
  }

  function needsSetup() {
    return !credential()
  }

  async function createSession(user) {
    const token = b64url(32)
    const tokenHash = sha256Hex(token)
    const expiresAt = now() + config.adminSessionTtlMs
    await store.mutate((state) => {
      state.admin.sessions = state.admin.sessions.filter((s) => s.expires_at > now())
      if (state.admin.sessions.length >= 5) {
        state.admin.sessions.sort((a, b) => a.created_at - b.created_at)
        state.admin.sessions.splice(0, state.admin.sessions.length - 4)
      }
      state.admin.sessions.push({
        id: 'as_' + randomUUID(),
        token_hash: tokenHash,
        source: 'password',
        user,
        created_at: now(),
        expires_at: expiresAt,
        last_seen_at: now(),
      })
    }, { flush: true })
    return { token, user, expiresAt }
  }

  /** 首次初始化管理员账号：仅在尚未设置凭据时可用 */
  async function setup({ username, password } = {}) {
    if (credential()) throw httpError(409, '管理员账号已初始化，请直接使用账号密码登录')
    const name = normalizeUsername(username)
    assertUsername(name)
    assertPassword(password)
    const salt = randomBytes(16).toString('hex')
    const hash = await derive(password, salt)
    await store.mutate((state) => {
      state.admin.credential = { username: name, salt, hash, created_at: now(), updated_at: now() }
    }, { flush: true })
    log(`管理员账号已初始化（${name}），管理后台使用账号密码登录`)
    return createSession(sessionUser(name))
  }

  /** 管理后台账号密码登录，与企业微信扫码（上游连接）完全独立 */
  async function login({ username, password, ip = '' } = {}) {
    const current = credential()
    if (!current) throw httpError(409, '尚未初始化管理员账号，请先创建账号密码')
    if (rateLimited(loginRate, ip)) throw httpError(429, '登录尝试过于频繁，请稍后再试')
    const name = normalizeUsername(username)
    const passwordOk = await matchesPassword(password, current)
    const nameOk = name.toLowerCase() === String(current.username || '').toLowerCase()
    if (!passwordOk || !nameOk) {
      log(`管理后台登录失败（账号 ${name || '-'}${ip ? `，IP ${ip}` : ''}）`)
      throw httpError(401, '账号或密码不正确')
    }
    log(`管理后台登录成功（${current.username}${ip ? `，IP ${ip}` : ''}）`)
    return createSession(sessionUser(current.username))
  }

  async function changePassword({ session, currentPassword, nextPassword } = {}) {
    const current = credential()
    if (!current) throw httpError(409, '尚未初始化管理员账号')
    if (!(await matchesPassword(currentPassword, current))) throw httpError(400, '当前密码不正确')
    assertPassword(nextPassword)
    const salt = randomBytes(16).toString('hex')
    const hash = await derive(nextPassword, salt)
    await store.mutate((state) => {
      state.admin.credential = { ...state.admin.credential, salt, hash, updated_at: now() }
      // 仅保留当前会话，其他设备需重新登录
      state.admin.sessions = state.admin.sessions.filter((s) => s.id === session.id)
    }, { flush: true })
    log('管理员密码已更新，其余管理会话已失效')
  }

  async function begin({ ip = '', mode = 'popup' } = {}) {
    if (mode !== 'popup' && mode !== 'embed') throw httpError(400, '不支持的扫码方式')
    if (!upstream.configured) {
      throw httpError(503, '未配置上游平台地址：请在设置中填写上游平台地址后重启服务')
    }
    if (rateLimited(scanRate, ip)) throw httpError(429, '登录尝试过于频繁，请稍后再试')
    prune()
    const pending = [...attempts.values()].filter((a) => a.status === 'pending')
    if (pending.length >= 5) throw httpError(429, '当前扫码登录尝试过多，请稍后再试')

    const ticketInfo = await upstream.beginTicket()
    const { ticket, authUrl, expiresIn } = ticketInfo
    let scan = null
    if (mode === 'embed') {
      try {
        scan = await upstream.prepareEmbeddedScan({ authUrl })
      } catch (err) {
        throw httpError(502, err instanceof Error ? err.message : '获取企业微信二维码失败')
      }
    }
    const attempt = {
      id: 'at_' + b64url(12),
      ticket,
      bindHash: '',
      status: 'pending',
      mode,
      createdAt: now(),
      expiresAt: now() + expiresIn * 1000 + 5000,
      user: null,
      error: null,
      timer: null,
      abort: mode === 'embed' ? new AbortController() : null,
    }
    const bindToken = b64url(16)
    attempt.bindHash = sha256Hex(bindToken)
    attempts.set(attempt.id, attempt)
    log(`扫码连接已发起（${attempt.id}，方式 ${mode}，有效期 ${expiresIn}s）`)
    if (mode === 'embed') void watchEmbeddedLoop(attempt, scan, ticketInfo)
    else void pollLoop(attempt)
    return {
      attemptId: attempt.id,
      authUrl,
      expiresIn,
      bindToken,
      mode,
      qrDataUrl: scan?.qrDataUrl ?? null,
    }
  }

  async function pollLoop(attempt) {
    let delay = 1000
    log(`扫码连接等待确认（${attempt.id}）`)
    while (now() < attempt.expiresAt && attempt.status === 'pending') {
      await sleep(delay)
      if (attempt.status !== 'pending') return
      delay = 2000 + Math.floor(Math.random() * 400) - 200
      let result
      try {
        result = await upstream.pollTicket(attempt.ticket)
      } catch (err) {
        attempt.error = err.message
        if (attempt.loggedError !== err.message) {
          attempt.loggedError = err.message
          log(`扫码状态查询失败（${attempt.id}）：${err.message}`)
        }
        continue
      }
      if (result.status === 'approved') {
        try {
          await upstream.establishSession(result.session, { source: 'scan' })
        } catch (err) {
          attempt.status = 'error'
          attempt.error = err.message
          log(`扫码已批准但保存上游会话失败（${attempt.id}）：${err.message}`)
          return
        }
        attempt.status = 'approved'
        attempt.user = result.session.user
        log(`上游连接已建立（${attempt.id}，用户 ${result.session.user.username || result.session.user.id}）`)
        return
      }
      if (result.status === 'expired') {
        attempt.status = 'expired'
        attempt.error = result.error
        log(`扫码连接已失效（${attempt.id}）：${attempt.error || '上游未确认'}`)
        return
      }
    }
    if (attempt.status === 'pending') {
      attempt.status = 'expired'
      attempt.error = attempt.error || '二维码已失效，请重新刷新'
      log(`扫码连接等待超时（${attempt.id}），前端将收到 expired`)
    }
  }

  async function watchEmbeddedLoop(attempt, scan, ticketInfo) {
    const deadline = attempt.createdAt + Math.min(ticketInfo.expiresIn * 1000, 180_000)
    try {
      const outcome = await upstream.watchEmbeddedScan(scan, {
        ticket: ticketInfo.ticket,
        deadline,
        signal: attempt.abort?.signal,
      })
      if (attempt.status !== 'pending') return
      if (outcome.status === 'approved') {
        try {
          await upstream.establishSession(outcome.session, { source: 'scan-embed' })
          attempt.status = 'approved'
          attempt.user = outcome.session.user
          log(`内嵌扫码连接已建立（${attempt.id}，用户 ${outcome.session.user.username || outcome.session.user.id}）`)
        } catch (err) {
          attempt.status = 'error'
          attempt.error = err.message
          log(`内嵌扫码已批准但保存上游会话失败（${attempt.id}）：${err.message}`)
        }
        return
      }
      if (outcome.status === 'expired') {
        attempt.status = 'expired'
        attempt.error = outcome.error || '二维码已失效，请重新刷新'
        log(`内嵌扫码连接已失效（${attempt.id}）：${attempt.error}`)
        return
      }
      attempt.status = 'error'
      attempt.error = outcome.error || '扫码连接失败'
      log(`内嵌扫码连接失败（${attempt.id}）：${attempt.error}`)
    } catch (err) {
      if (attempt.status !== 'pending') return
      attempt.status = 'error'
      attempt.error = err?.message || '扫码连接失败'
      log(`内嵌扫码连接异常（${attempt.id}）：${attempt.error}`)
    } finally {
      attempt.abort = null
    }
  }

  function poll({ attemptId, bindToken }) {
    const bindHash = sha256Hex(bindToken || '')
    const attempt = attempts.get(attemptId)
    if (!attempt) throw httpError(404, '登录尝试不存在')
    if (!attempt.bindHash || !safeEqualHex(attempt.bindHash, bindHash)) {
      if (!attempt.loggedDenied) {
        attempt.loggedDenied = true
        log(`扫码状态查询被拒绝（${attemptId}）：绑定凭据不匹配，可能是 admin_bind Cookie 丢失`)
      }
      throw httpError(404, '登录尝试不存在')
    }
    return {
      status: attempt.status,
      user: attempt.user ?? undefined,
      error: attempt.error ?? undefined,
    }
  }

  function verify(cookieHeader) {
    const token = parseCookies(cookieHeader || '').admin_session
    if (!token) return null
    const hash = sha256Hex(token)
    const session = store.get().admin.sessions.find((s) => safeEqualHex(s.token_hash, hash))
    if (!session || session.expires_at <= now()) return null
    session.last_seen_at = now()
    store.touch()
    return session
  }

  async function logout(session) {
    if (!session) return
    await store.mutate((state) => {
      state.admin.sessions = state.admin.sessions.filter((s) => s.id !== session.id)
    }, { flush: true })
  }

  return {
    setup,
    login,
    changePassword,
    needsSetup,
    begin,
    poll,
    verify,
    logout,
    start,
    stop,
    prune,
  }
}

export { httpError }
