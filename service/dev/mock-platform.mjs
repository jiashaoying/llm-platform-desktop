#!/usr/bin/env node
// 离线 mock 上游平台：模拟扫码票据、令牌轮换、模型列表与流式对话，供本地联调与 e2e 使用。
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

const PORT = Number.parseInt(process.env.MOCK_PORT || '19100', 10)
const HOST = process.env.MOCK_HOST || '127.0.0.1'

const state = {
  tickets: new Map(),
  qrKeys: new Map(),
  accessToken: '',
  refreshToken: '',
  accessExpiresAt: 0,
  refreshCounter: 0,
  force401Once: false,
  qrFetches: 0,
  qrImageFetches: 0,
  qrLongPolls: 0,
}

const MOCK_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function escapeHtml(value) {
  return String(value).replace(/[<>&"']/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;',
  })[char] || char)
}

function approveEntry(entry) {
  entry.approved = true
  if (!entry.authCode) entry.authCode = 'mock-code-' + randomBytes(8).toString('hex')
}

function sendJsonp(res, payload) {
  const text = `window.wxWW.cb(${JSON.stringify(payload)});`
  const data = Buffer.from(text)
  res.writeHead(200, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
  })
  res.end(data)
}

function issueTokens(ttlMs = 7200_000) {
  state.refreshCounter += 1
  state.accessToken = `mock-access-${state.refreshCounter}-${randomBytes(4).toString('hex')}`
  state.refreshToken = `mock-refresh-${state.refreshCounter}-${randomBytes(4).toString('hex')}`
  state.accessExpiresAt = Date.now() + ttlMs
  return {
    access_token: state.accessToken,
    refresh_token: state.refreshToken,
    token_type: 'Bearer',
    expires_in: Math.floor(ttlMs / 1000),
    user: { id: 1, username: 'demo-user', display_name: '演示用户' },
  }
}

function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length })
  res.end(data)
}

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', () => resolve({}))
  })
}

function bearerOk(req) {
  const auth = String(req.headers.authorization || '')
  if (!auth.startsWith('Bearer ')) return false
  if (auth.slice(7) !== state.accessToken) return false
  return Date.now() < state.accessExpiresAt
}

function sseWrite(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`)
}

async function handleChat(req, res, body) {
  if (state.force401Once) {
    state.force401Once = false
    sendJson(res, 401, { error: { message: 'mock forced 401', type: 'authentication_error' } })
    return
  }
  if (!bearerOk(req)) {
    sendJson(res, 401, { error: { message: 'Authorization required', type: 'authentication_error' } })
    return
  }
  const wantTools = Array.isArray(body.tools) && body.tools.length > 0
  const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user')
  const userText = typeof lastUser?.content === 'string'
    ? lastUser.content
    : JSON.stringify(lastUser?.content ?? '')

  if (!body.stream) {
    const message = { role: 'assistant', content: '' }
    if (wantTools) {
      message.content = null
      message.tool_calls = [{
        id: 'call_mock_1',
        type: 'function',
        function: { name: 'get_weather', arguments: JSON.stringify({ city: '示例市' }) },
      }]
    } else {
      message.reasoning_content = `分析用户请求：${userText.slice(0, 40)}`
      message.content = `这是 mock 回复：${userText.slice(0, 80)}`
    }
    sendJson(res, 200, {
      id: 'chatcmpl-mock',
      object: 'chat.completion',
      model: body.model || 'mock-large',
      choices: [{
        index: 0,
        message,
        finish_reason: wantTools ? 'tool_calls' : 'stop',
      }],
      usage: { prompt_tokens: 12, completion_tokens: 9, total_tokens: 21 },
    })
    return
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
  })
  const base = { id: 'chatcmpl-mock', object: 'chat.completion.chunk', model: body.model || 'mock-large' }
  sseWrite(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] })

  if (wantTools) {
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_mock_1', type: 'function', function: { name: 'get_weather', arguments: '' } }] }, finish_reason: null }] })
    await new Promise((r) => setTimeout(r, 15))
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":' } }] }, finish_reason: null }] })
    await new Promise((r) => setTimeout(r, 15))
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"示例市"}' } }] }, finish_reason: null }] })
    sseWrite(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
  } else {
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { reasoning_content: '先理解问题…' }, finish_reason: null }] })
    await new Promise((r) => setTimeout(r, 15))
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { reasoning_content: `定位到关键词「${userText.slice(0, 20)}」。` }, finish_reason: null }] })
    await new Promise((r) => setTimeout(r, 15))
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { content: '你好，' }, finish_reason: null }] })
    await new Promise((r) => setTimeout(r, 15))
    sseWrite(res, { ...base, choices: [{ index: 0, delta: { content: '这是来自 mock 上游的流式回复。' }, finish_reason: null }] })
    sseWrite(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
  }
  sseWrite(res, { ...base, choices: [], usage: { prompt_tokens: 12, completion_tokens: 9, total_tokens: 21 } })
  res.write('data: [DONE]\n\n')
  res.end()
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const { pathname } = url
  const method = req.method || 'GET'

  if (pathname === '/api/v1/auth/wecom/ticket' && method === 'POST') {
    const ticket = 'mock-ticket-' + randomBytes(8).toString('hex')
    const qrKey = 'mock-qrkey-' + randomBytes(6).toString('hex')
    state.tickets.set(ticket, {
      ticket,
      qrKey,
      polls: 0,
      approved: false,
      issued: false,
      authCode: '',
      createdAt: Date.now(),
    })
    state.qrKeys.set(qrKey, ticket)
    const authParams = new URLSearchParams({
      ticket,
      appid: 'mock-appid',
      agentid: '1000002',
      redirect_uri: 'https://mock.example.com/callback',
      state: 'mock-state',
    })
    sendJson(res, 200, {
      ticket,
      auth_url: `/mock/qr?${authParams.toString()}`,
      expires_in: 180,
    })
    return
  }

  if (pathname === '/api/v1/auth/wecom/status' && method === 'GET') {
    const ticket = url.searchParams.get('ticket') || ''
    const entry = state.tickets.get(ticket)
    if (!entry) {
      sendJson(res, 410, { status: 'expired', error: '二维码已失效，请刷新后重试' })
      return
    }
    if (Date.now() - entry.createdAt > 180_000) {
      sendJson(res, 200, { status: 'expired', error: '二维码已失效，请刷新后重试' })
      return
    }
    entry.polls += 1
    if (!entry.approved && entry.polls >= 3) entry.approved = true
    if (!entry.approved) {
      sendJson(res, 200, { status: 'pending' })
      return
    }
    if (entry.issued) {
      sendJson(res, 410, { status: 'expired', error: '登录票据已使用，请重新扫码' })
      return
    }
    entry.issued = true
    sendJson(res, 200, { status: 'approved', ...issueTokens() })
    return
  }

  if (pathname === '/api/v1/auth/wecom/complete' && method === 'POST') {
    const body = await readJson(req)
    const entry = state.tickets.get(body.ticket || '')
    if (!entry) {
      sendJson(res, 410, { status: 'expired', error: '登录票据已失效，请重新扫码' })
      return
    }
    if (!entry.approved) {
      sendJson(res, 409, { error: '扫码尚未确认' })
      return
    }
    if (!body.code || body.code !== entry.authCode) {
      sendJson(res, 400, { error: '授权码无效' })
      return
    }
    if (entry.issued) {
      sendJson(res, 410, { status: 'expired', error: '登录票据已使用，请重新扫码' })
      return
    }
    entry.issued = true
    sendJson(res, 200, issueTokens())
    return
  }

  if (pathname === '/api/v1/auth/refresh' && method === 'POST') {
    const body = await readJson(req)
    if (!body.refresh_token || body.refresh_token !== state.refreshToken) {
      sendJson(res, 401, { error: 'invalid refresh token' })
      return
    }
    sendJson(res, 200, issueTokens())
    return
  }

  if (pathname === '/api/v1/auth/me' && method === 'GET') {
    if (!bearerOk(req)) {
      sendJson(res, 401, { error: 'Authorization header is required' })
      return
    }
    sendJson(res, 200, {
      id: 1,
      username: 'mock-user',
      nickname: '测试用户',
      alias: 'mock-alias',
      position: '测试工程师',
      role: 'user',
      org_id: 1,
    })
    return
  }

  if (pathname === '/api/v1/agent/quota' && method === 'GET') {
    if (!bearerOk(req)) {
      sendJson(res, 401, { error: 'Authorization header is required' })
      return
    }
    sendJson(res, 200, {
      credits_limit: 1000,
      credits_remaining: 820.5,
      credits_used: 179.5,
      plan_name: 'Free',
      subscription_status: 'free',
      has_paid_credits: true,
    })
    return
  }

  if (pathname === '/api/v1/agent/models' && method === 'GET') {
    if (!bearerOk(req)) {
      sendJson(res, 401, { error: 'Authorization header is required' })
      return
    }
    sendJson(res, 200, {
      models: [
        {
          modelId: 'mock-large',
          modelName: 'Mock Large',
          provider: 'mock',
          apiFormat: 'openai',
          supportsImage: false,
          supportsThinking: true,
          contextWindow: 131072,
          costMultiplier: 1,
        },
      ],
    })
    return
  }

  if (pathname === '/api/v1/agent/chat/completions' && method === 'POST') {
    const body = await readJson(req)
    await handleChat(req, res, body)
    return
  }

  if (pathname === '/mock/approve' && method === 'POST') {
    const body = await readJson(req)
    let approved = []
    if (body.ticket) {
      const entry = state.tickets.get(body.ticket)
      if (entry) {
        approveEntry(entry)
        approved = [entry.ticket]
      }
    } else {
      for (const entry of state.tickets.values()) {
        if (Date.now() - entry.createdAt <= 180_000 && !entry.issued) {
          approveEntry(entry)
          approved.push(entry.ticket)
        }
      }
    }
    sendJson(res, 200, { approved })
    return
  }

  if (pathname === '/mock/expire-access' && method === 'POST') {
    state.accessExpiresAt = 0
    sendJson(res, 200, { ok: true })
    return
  }

  if (pathname === '/mock/force-401-once' && method === 'POST') {
    state.force401Once = true
    sendJson(res, 200, { ok: true })
    return
  }

  if (pathname === '/mock/state' && method === 'GET') {
    sendJson(res, 200, {
      refreshCounter: state.refreshCounter,
      accessExpiresAt: state.accessExpiresAt,
      hasAccess: Boolean(state.accessToken),
      force401Once: state.force401Once,
      qrFetches: state.qrFetches,
      qrImageFetches: state.qrImageFetches,
      qrLongPolls: state.qrLongPolls,
      tickets: [...state.tickets.values()].map((entry) => ({
        ticket: entry.ticket,
        polls: entry.polls,
        approved: entry.approved,
        issued: entry.issued,
      })),
    })
    return
  }

  if (pathname === '/wwopen/sso/qrImg' && method === 'GET') {
    state.qrImageFetches += 1
    const key = url.searchParams.get('key') || ''
    if (!state.qrKeys.has(key)) {
      sendJson(res, 404, { error: 'qr key not found' })
      return
    }
    const png = Buffer.from(MOCK_PNG_BASE64, 'base64')
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': png.length,
      'Cache-Control': 'no-store',
    })
    res.end(png)
    return
  }

  if (pathname === '/wwopen/sso/l/qrConnect' && method === 'GET') {
    state.qrLongPolls += 1
    const key = url.searchParams.get('key') || ''
    const paramsOk = ['appid', 'agentid', 'redirect_uri', 'state']
      .every((name) => Boolean(url.searchParams.get(name)))
    const cookie = String(req.headers.cookie || '')
    const cookieOk = cookie.includes('wwrtx.vid=mock-vid')
    const ticket = state.qrKeys.get(key)
    const entry = ticket ? state.tickets.get(ticket) : null
    if (!paramsOk || !key) {
      sendJsonp(res, { status: 'QRCODE_SCAN_ERR', errmsg: '缺少企业微信扫码参数' })
      return
    }
    if (!cookieOk) {
      sendJsonp(res, { status: 'QRCODE_SCAN_ERR', errmsg: '缺少 wwrtx Cookie' })
      return
    }
    if (!entry) {
      sendJsonp(res, { status: 'QRCODE_SCAN_ERR', errmsg: '二维码不存在' })
      return
    }
    if (Date.now() - entry.createdAt > 180_000) {
      sendJsonp(res, { status: 'QRCODE_SCAN_EXPIRED', errmsg: '二维码已失效' })
      return
    }
    if (entry.issued) {
      sendJsonp(res, { status: 'QRCODE_SCAN_EXPIRED', errmsg: '二维码已使用' })
      return
    }
    if (!entry.approved) {
      sendJsonp(res, { status: 'QRCODE_SCAN_ING' })
      return
    }
    sendJsonp(res, { status: 'QRCODE_SCAN_OK', auth_code: entry.authCode })
    return
  }

  if (pathname === '/mock/qr' && method === 'GET') {
    state.qrFetches += 1
    const ticket = url.searchParams.get('ticket') || ''
    const entry = state.tickets.get(ticket)
    const qrImg = entry
      ? `<img src="/wwopen/sso/qrImg?key=${encodeURIComponent(entry.qrKey)}" alt="Mock 企业微信二维码">`
      : ''
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': [
        'wwrtx.vid=mock-vid; Path=/; HttpOnly',
        'wwrtx.sid=mock-sid; Path=/; HttpOnly',
      ],
    })
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>Mock 扫码页</title>
<body style="font-family:system-ui;padding:40px;text-align:center">
<h2>Mock 企业扫码登录</h2>
<p>票据：<code>${escapeHtml(ticket)}</code></p>
${qrImg}
<p>这是离线 mock 页。调用 <code>POST /mock/approve</code> 即视为扫码确认。</p>
</body></html>`)
    return
  }

  sendJson(res, 404, { error: 'not found' })
})

server.listen(PORT, HOST, () => {
  console.log(`[mock-platform] listening on http://${HOST}:${PORT}`)
})
