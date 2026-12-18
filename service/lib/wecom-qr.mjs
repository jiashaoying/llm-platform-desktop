const WECOM_ORIGIN = 'https://open.work.weixin.qq.com'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47])

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout(timeoutMs, signal) {
  const signals = [AbortSignal.timeout(Math.max(1, timeoutMs))]
  if (signal) signals.push(signal)
  return AbortSignal.any(signals)
}

function isAbort(err) {
  return err?.name === 'AbortError'
}

function isTimeout(err) {
  return err?.name === 'TimeoutError'
}

function errorMessage(err, fallback) {
  if (isTimeout(err)) return fallback || '请求超时'
  return err?.message || fallback
}

function isAllowedUrl(raw, upstreamBaseUrl) {
  let url
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol === 'https:') {
    if (url.hostname === 'open.work.weixin.qq.com') return true
    if (upstreamBaseUrl) {
      try {
        const base = new URL(upstreamBaseUrl)
        return base.protocol === 'https:' && url.origin === base.origin
      } catch {
        return false
      }
    }
    return false
  }
  if (url.protocol === 'http:' && upstreamBaseUrl) {
    try {
      const base = new URL(upstreamBaseUrl)
      return base.protocol === 'http:' && url.origin === base.origin
    } catch {
      return false
    }
  }
  return false
}

function createCookieJar() {
  const cookies = new Map()
  return {
    capture(headers) {
      if (!headers) return
      const getSetCookie = typeof headers.getSetCookie === 'function' ? headers.getSetCookie.bind(headers) : null
      const raw = getSetCookie
        ? getSetCookie()
        : (headers.get('set-cookie') ? [headers.get('set-cookie')] : [])
      for (const item of raw || []) {
        const first = String(item).split(';')[0]
        const index = first.indexOf('=')
        if (index <= 0) continue
        const name = first.slice(0, index).trim()
        const value = first.slice(index + 1).trim()
        if (!name.toLowerCase().startsWith('wwrtx.')) continue
        cookies.set(name, value)
      }
    },
    header() {
      return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    },
  }
}

async function readBufferLimited(res, maxBytes, label) {
  const length = Number(res.headers.get('content-length') || 0)
  if (length > maxBytes) throw new Error(`${label}超过大小限制`)
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > maxBytes) throw new Error(`${label}超过大小限制`)
  return buffer
}

async function fetchWithRedirects({
  url,
  label,
  accept,
  upstreamBaseUrl,
  fetchImpl,
  cookieJar,
  timeoutMs,
  maxRedirects = 5,
}) {
  let current = url
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (!isAllowedUrl(current, upstreamBaseUrl)) {
      throw new Error(`${label}地址不在允许范围内`)
    }
    const headers = { Accept: accept }
    const cookie = cookieJar.header()
    if (cookie) headers.Cookie = cookie
    let res
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: withTimeout(timeoutMs),
      })
    } catch (err) {
      throw new Error(`${label}失败：${errorMessage(err)}`)
    }
    cookieJar.capture(res.headers)
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new Error(`${label}重定向缺少地址`)
      current = new URL(location, current).toString()
      continue
    }
    if (!res.ok) throw new Error(`${label}失败（HTTP ${res.status}）`)
    return { res, url: current }
  }
  throw new Error(`${label}重定向次数过多`)
}

function extractQrImageSrc(html) {
  const normalized = html.replace(/&amp;/gi, '&')
  const patterns = [
    /src\s*=\s*["']([^"']*qrImg\?[^"']+)["']/i,
    /src\s*=\s*([^\s"'<>]*qrImg\?[^\s"'<>]+)/i,
    /(qrImg\?key=[^"'\s<>]+)/i,
    /(qrImg\?[^"'\s<>]+)/i,
  ]
  for (const pattern of patterns) {
    const match = normalized.match(pattern)
    if (match?.[1]) return match[1]
  }
  return ''
}

function parseJsonp(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) throw new Error('扫码状态响应为空')
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed)
  const start = trimmed.indexOf('(')
  const end = trimmed.lastIndexOf(')')
  if (start < 0 || end <= start) throw new Error('扫码状态响应格式无效')
  const inner = trimmed.slice(start + 1, end).trim()
  if (!inner) throw new Error('扫码状态响应为空')
  return JSON.parse(inner)
}

function outcomeFromPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { status: 'error', error: '扫码状态响应为空' }
  }
  const result = payload.result && typeof payload.result === 'object' ? payload.result : payload
  const code = payload.auth_code ?? payload.authCode ?? result.auth_code ?? result.authCode
  if (typeof code === 'string' && code) {
    return { status: 'approved', code }
  }
  const rawStatus = payload.status ?? result.status ?? payload.errcode ?? payload.errCode ?? result.errcode ?? result.errCode
  const status = String(rawStatus ?? '').trim()
  const upper = status.toUpperCase()
  const message = String(
    payload.error || payload.errmsg || payload.message
    || result.error || result.errmsg || result.message || '',
  )
  if (upper.includes('QRCODE_SCAN_ING') || upper.includes('QRCODE_SCAN_NEVER') || upper === 'PENDING') {
    return { status: 'pending' }
  }
  if (upper.includes('EXPIRED') || upper.includes('QRCODE_SCAN_EXPIRED')) {
    return { status: 'expired', error: message || '二维码已过期，请刷新后重试' }
  }
  if (upper.includes('ERR') || upper.includes('QRCODE_SCAN_ERR')) {
    return { status: 'error', error: message || '企业微信扫码状态异常' }
  }
  if (!status) return { status: 'error', error: message || '扫码状态响应为空' }
  return { status: 'error', error: message || `扫码登录失败（${status}）` }
}

function buildLongPollUrl(authUrl, qrImageUrl, key) {
  const auth = new URL(authUrl)
  const origin = new URL(qrImageUrl).origin || WECOM_ORIGIN
  const params = new URLSearchParams()
  for (const name of ['appid', 'agentid', 'redirect_uri', 'state']) {
    const value = auth.searchParams.get(name)
    if (value !== null) params.set(name, value)
  }
  params.set('key', key)
  return `${origin}/wwopen/sso/l/qrConnect?${params.toString()}`
}

function resolveKeyFromImageUrl(imageUrl) {
  try {
    const url = new URL(imageUrl)
    return url.searchParams.get('key') || ''
  } catch {
    return ''
  }
}

export async function prepareWecomQr({
  authUrl,
  upstreamBaseUrl,
  fetchImpl = fetch,
  timeoutMs = 15_000,
  maxHtmlBytes = 512 * 1024,
  maxImageBytes = 2 * 1024 * 1024,
}) {
  if (!authUrl) throw new Error('缺少企业微信扫码页地址')
  if (!isAllowedUrl(authUrl, upstreamBaseUrl)) throw new Error('企业微信扫码页地址不在允许范围内')
  const cookieJar = createCookieJar()

  const { res: pageRes, url: pageUrl } = await fetchWithRedirects({
    url: authUrl,
    label: '获取企业微信扫码页',
    accept: 'text/html,application/xhtml+xml',
    upstreamBaseUrl,
    fetchImpl,
    cookieJar,
    timeoutMs,
  })
  const contentType = String(pageRes.headers.get('content-type') || '').toLowerCase()
  if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    throw new Error('企业微信扫码页返回了非 HTML 内容')
  }
  const html = (await readBufferLimited(pageRes, maxHtmlBytes, '企业微信扫码页')).toString('utf8')
  const imageSrc = extractQrImageSrc(html)
  if (!imageSrc) throw new Error('未在企业微信扫码页中找到二维码')
  let imageUrl
  try {
    imageUrl = new URL(imageSrc, pageUrl).toString()
  } catch {
    throw new Error('企业微信二维码地址无效')
  }
  if (!isAllowedUrl(imageUrl, upstreamBaseUrl)) throw new Error('企业微信二维码地址不在允许范围内')
  const key = resolveKeyFromImageUrl(imageUrl)
  if (!key) throw new Error('企业微信二维码缺少 key')

  const { res: imageRes } = await fetchWithRedirects({
    url: imageUrl,
    label: '获取企业微信二维码图片',
    accept: 'image/png,image/*;q=0.8',
    upstreamBaseUrl,
    fetchImpl,
    cookieJar,
    timeoutMs,
    maxRedirects: 3,
  })
  const imageBytes = await readBufferLimited(imageRes, maxImageBytes, '企业微信二维码图片')
  const imageType = String(imageRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const isPng = imageBytes.length >= PNG_SIGNATURE.length
    && imageBytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  if (!isPng && imageType !== 'image/png') {
    throw new Error('企业微信二维码图片格式无效')
  }
  const qrDataUrl = `data:image/png;base64,${imageBytes.toString('base64')}`
  const longPollUrl = buildLongPollUrl(authUrl, imageUrl, key)
  if (!isAllowedUrl(longPollUrl, upstreamBaseUrl)) {
    throw new Error('企业微信扫码状态地址不在允许范围内')
  }
  return {
    qrDataUrl,
    key,
    authUrl,
    longPollUrl,
    cookieHeader: cookieJar.header(),
  }
}

export async function watchWecomQr({
  scan,
  deadline,
  fetchImpl = fetch,
  signal,
  now = Date.now,
  pollTimeoutMs = 45_000,
  retryDelayMs = 1000,
}) {
  if (!scan?.longPollUrl || !scan?.key) {
    return { status: 'error', error: '缺少企业微信二维码信息' }
  }
  let lastError = ''
  while (!signal?.aborted && now() < deadline) {
    const remaining = deadline - now()
    if (remaining <= 0) break
    const timeoutMs = Math.min(pollTimeoutMs, Math.max(1000, remaining))
    try {
      const headers = { Accept: 'application/json,text/javascript,*/*' }
      if (scan.cookieHeader) headers.Cookie = scan.cookieHeader
      const res = await fetchImpl(scan.longPollUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: withTimeout(timeoutMs, signal),
      })
      if (res.status >= 300 && res.status < 400) {
        return { status: 'error', error: `扫码状态请求被重定向（HTTP ${res.status}）` }
      }
      const body = await readBufferLimited(res, 64 * 1024, '扫码状态响应')
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          return { status: 'error', error: `获取扫码状态失败（HTTP ${res.status}）` }
        }
        lastError = `扫码状态请求失败（HTTP ${res.status}）`
        await sleep(Math.min(retryDelayMs, Math.max(0, deadline - now())))
        continue
      }
      const payload = parseJsonp(body.toString('utf8'))
      const outcome = outcomeFromPayload(payload)
      if (outcome.status === 'pending') {
        if (now() + retryDelayMs < deadline) await sleep(retryDelayMs)
        continue
      }
      if (outcome.status === 'approved' || outcome.status === 'expired' || outcome.status === 'error') {
        return outcome
      }
      lastError = outcome.error || '扫码状态异常'
    } catch (err) {
      if (isAbort(err) && signal?.aborted) {
        return { status: 'expired', error: '扫码登录已取消' }
      }
      lastError = errorMessage(err, '获取扫码状态失败')
    }
    const wait = Math.min(retryDelayMs, Math.max(0, deadline - now()))
    if (wait > 0) await sleep(wait)
  }
  if (signal?.aborted) return { status: 'expired', error: '扫码登录已取消' }
  return { status: 'expired', error: lastError || '二维码已失效，请重新刷新' }
}
