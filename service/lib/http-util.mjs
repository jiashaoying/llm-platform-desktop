import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

export class BodyTooLargeError extends Error {
  constructor(limit) {
    super(`请求体超过上限 ${limit} 字节`)
    this.code = 'body_too_large'
  }
}

export function sendJson(res, status, body, headers = {}) {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(data)
}

export function readBody(req, limit) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      fn(value)
    }
    const onData = (chunk) => {
      size += chunk.length
      if (size > limit) {
        finish(reject, new BodyTooLargeError(limit))
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => finish(resolvePromise, Buffer.concat(chunks))
    const onError = (err) => finish(reject, err)
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

export async function readJsonBody(req, limit) {
  const buf = await readBody(req, limit)
  if (!buf.length) return {}
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { code: 'invalid_json' })
  }
}

export function parseCookies(header = '') {
  const out = {}
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    const key = part.slice(0, i).trim()
    const value = part.slice(i + 1).trim()
    if (!key || key in out) continue
    try {
      out[key] = decodeURIComponent(value)
    } catch {
      out[key] = value
    }
  }
  return out
}

export function serializeCookie(name, value, {
  maxAge,
  cookiePath = '/',
  httpOnly = true,
  secure = false,
  sameSite = 'Lax',
} = {}) {
  let str = `${name}=${encodeURIComponent(value)}; Path=${cookiePath}; SameSite=${sameSite}`
  if (httpOnly) str += '; HttpOnly'
  if (secure) str += '; Secure'
  if (maxAge !== undefined) str += `; Max-Age=${Math.max(0, Math.floor(maxAge))}`
  return str
}

export function clearCookie(name, cookiePath = '/') {
  return `${name}=; Path=${cookiePath}; Max-Age=0; HttpOnly; SameSite=Lax`
}

export function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

export function writeChunk(res, buf) {
  if (res.destroyed || res.writableEnded) return Promise.resolve(false)
  return new Promise((resolvePromise) => {
    let settled = false
    const done = (ok) => {
      if (settled) return
      settled = true
      res.removeListener('drain', onDrain)
      res.removeListener('close', onClose)
      resolvePromise(ok)
    }
    const onDrain = () => done(true)
    const onClose = () => done(false)
    if (res.write(buf)) {
      resolvePromise(true)
      return
    }
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade',
  'proxy-authorization', 'proxy-authenticate', 'content-length', 'content-encoding', 'set-cookie',
])

export function forwardHeaders(upstreamHeaders, extra = {}) {
  const out = {}
  upstreamHeaders.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) out[key] = value
  })
  out['Cache-Control'] = 'no-store'
  return { ...out, ...extra }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

export async function serveStatic(res, publicDir, pathname, headers = {}) {
  let rel = pathname
  try {
    rel = decodeURIComponent(pathname)
  } catch {
    // keep raw path when encoding is broken
  }
  if (rel === '/' || rel === '') rel = '/index.html'
  const file = resolve(publicDir, '.' + rel)
  if (!(file === publicDir || file.startsWith(publicDir + sep))) {
    sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } })
    return
  }
  let st
  try {
    st = await stat(file)
  } catch {
    sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } })
    return
  }
  if (!st.isFile()) {
    sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } })
    return
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-store',
    ...headers,
  })
  createReadStream(file).pipe(res)
}
