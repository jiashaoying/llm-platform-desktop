import { forwardHeaders, sendJson, writeChunk } from './http-util.mjs'
import { createSSEParser, formatSSE } from './sse.mjs'
import { anthropicToOpenAI, estimateTokens } from './anthropic-request.mjs'
import { openAIToAnthropic } from './anthropic-response.mjs'
import { createAnthropicStreamTranslator } from './anthropic-stream.mjs'
import { UpstreamError } from './upstream.mjs'

function trimText(text, max = 500) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function sendOpenAIError(res, status, message, type = 'upstream_error', code) {
  sendJson(res, status, {
    error: { message, type, ...(code ? { code } : {}) },
  })
}

function sendAnthropicError(res, status, message, type = 'api_error') {
  sendJson(res, status, { type: 'error', error: { type, message } })
}

function anthropicErrorType(status) {
  switch (status) {
    case 400: return 'invalid_request_error'
    case 401: return 'authentication_error'
    case 403: return 'permission_error'
    case 404: return 'not_found_error'
    case 413: return 'request_too_large'
    case 429: return 'rate_limit_error'
    case 529: return 'overloaded_error'
    default: return 'api_error'
  }
}

function mapUpstreamFailure(err) {
  if (err instanceof UpstreamError) {
    if (err.code === 'not_configured') return { status: 503, message: err.message }
    if (err.code === 'needs_login') return { status: 401, message: err.message }
    return { status: 502, message: err.message }
  }
  return { status: 502, message: '上游请求失败' }
}

function createTailTap(maxBytes) {
  let buf = Buffer.alloc(0)
  return {
    push(chunk) {
      buf = Buffer.concat([buf, chunk])
      if (buf.length > maxBytes) buf = buf.subarray(buf.length - maxBytes)
    },
    text() {
      return buf.toString('utf8')
    },
  }
}

function extractUsageFromText(text) {
  const index = text.lastIndexOf('"usage"')
  if (index < 0) return null
  const start = text.indexOf('{', index)
  if (start < 0) return null
  // usage 里可能嵌套 details 对象，用括号配对切出完整 JSON，避免正则被内层 {} 截断
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        try {
          const usage = JSON.parse(text.slice(start, i + 1))
          const input = usage.prompt_tokens ?? usage.input_tokens ?? null
          const output = usage.completion_tokens ?? usage.output_tokens ?? null
          const total = usage.total_tokens ?? (input !== null && output !== null ? input + output : null)
          return { input, output, total }
        } catch {
          return null
        }
      }
    }
  }
  return null
}

/** 截取 usage 附近的原文，便于日志排查上游到底返回了什么 */
function usageSnippet(text) {
  const index = text.lastIndexOf('"usage"')
  if (index < 0) return ''
  return text.slice(index, index + 200).replace(/\s+/g, ' ')
}

/** 上游是否已经给出结束原因（说明生成已完成，只剩收尾 chunk） */
const FINISH_RE = /"finish_reason"\s*:\s*"(?:stop|length|tool_calls|function_call|content_filter)"/

/**
 * 下游已断开时，把上游剩余的收尾数据（usage chunk、[DONE]）读完。
 * 仅用于统计 token，不再写回客户端，且有 2 秒上限，避免挂住连接。
 */
async function drainRemainder(reader, tap, limitMs = 2000) {
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timeout: true }), limitMs)
  })
  try {
    while (true) {
      const next = await Promise.race([reader.read(), timeout])
      if (next.timeout) {
        try {
          await reader.cancel()
        } catch {
          // ignore
        }
        break
      }
      if (next.done) break
      tap.push(Buffer.from(next.value))
    }
  } catch {
    // 上游已结束或被取消，忽略
  } finally {
    clearTimeout(timer)
  }
}

async function readLimitedText(response, limit) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  try {
    while (size < limit) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      size += value.length
    }
  } catch {
    // keep whatever was read
  } finally {
    try {
      await reader.cancel()
    } catch {
      // ignore
    }
  }
  return Buffer.concat(chunks).subarray(0, limit).toString('utf8')
}

export function createRelay({ config, upstream, log = () => {} }) {
  async function callUpstreamChat({ token, bodyBuf, signal }) {
    try {
      return await fetch(`${config.upstreamBaseUrl}/api/v1/agent/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          Authorization: `Bearer ${token}`,
        },
        body: bodyBuf,
        signal,
      })
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') throw err
      throw new UpstreamError('network', `无法连接上游平台：${err?.message || err}`)
    }
  }

  async function chatWithAuth(bodyBuf, signal) {
    let token = await upstream.requireAccessToken('relay')
    let response = await callUpstreamChat({ token, bodyBuf, signal })
    if (response.status === 401) {
      await upstream.refreshNow('relay-401')
      token = await upstream.requireAccessToken('relay-retry')
      response = await callUpstreamChat({ token, bodyBuf, signal })
    }
    return response
  }

  async function handleModels({ res, anthropic }) {
    let models
    try {
      models = await upstream.listModels()
    } catch (err) {
      const { status, message } = mapUpstreamFailure(err)
      if (anthropic) sendAnthropicError(res, status, message, anthropicErrorType(status))
      else sendOpenAIError(res, status, message)
      return
    }
    if (anthropic) {
      sendJson(res, 200, {
        data: models.map((model) => ({
          type: 'model',
          id: model.id,
          display_name: model.name || model.id,
          created_at: new Date().toISOString(),
        })),
        has_more: false,
        first_id: models[0]?.id ?? null,
        last_id: models.at(-1)?.id ?? null,
      })
      return
    }
    sendJson(res, 200, {
      object: 'list',
      data: models.map((model) => ({
        ...model.raw,
        id: model.id,
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: model.provider || 'upstream',
      })),
    })
  }

  async function handleChat({ req, res, rawBody }) {
    const info = {
      protocol: 'openai',
      endpoint: '/v1/chat/completions',
      stream: false,
      model: null,
      status: 0,
      usage: null,
      error: null,
    }

    let parsed
    try {
      parsed = JSON.parse(rawBody.toString('utf8'))
    } catch {
      sendOpenAIError(res, 400, '请求体不是合法 JSON', 'invalid_request_error')
      info.status = 400
      info.error = 'invalid_json'
      return info
    }
    info.stream = Boolean(parsed?.stream)
    info.model = typeof parsed?.model === 'string' ? parsed.model : null

    let bodyBuf = rawBody
    if (config.modelFallback && info.model) {
      try {
        const models = await upstream.listModels()
        if (models.length && !models.some((model) => model.id === info.model)) {
          const fallbackId = config.defaultModel || models[0].id
          parsed.model = fallbackId
          info.model = fallbackId
          info.model_fallback = true
          bodyBuf = Buffer.from(JSON.stringify(parsed))
        }
      } catch {
        // 模型列表不可用时保持原样转发
      }
    }

    // 流式请求注入 include_usage，让上游在末尾补一个 usage chunk，便于统计 token
    const plainBodyBuf = bodyBuf
    let usageInjected = false
    if (info.stream && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const options = parsed.stream_options && typeof parsed.stream_options === 'object' ? parsed.stream_options : {}
      parsed.stream_options = { include_usage: true, ...options }
      bodyBuf = Buffer.from(JSON.stringify(parsed))
      usageInjected = true
    }

    const clientAbort = new AbortController()
    let clientGone = false
    // 流式分支把上游尾部数据挂到这里，用于判断下游断开时生成是否已完成
    let streamTap = null
    const onClose = () => {
      if (!res.writableEnded) {
        clientGone = true
        // 上游已给出 finish_reason 时不立刻取消，否则读不到 usage chunk；
        // 生成中途被取消则立即 abort，避免白烧上游额度
        if (!(streamTap && FINISH_RE.test(streamTap.text()))) clientAbort.abort()
      }
    }
    res.on('close', onClose)
    const signal = AbortSignal.any([clientAbort.signal, AbortSignal.timeout(config.streamTimeoutMs)])

    let upstreamRes
    try {
      upstreamRes = await chatWithAuth(bodyBuf, signal)
      // 上游不认识 stream_options 时会整条请求 400，去掉参数重试一次
      if (usageInjected && upstreamRes.status === 400) {
        try {
          await upstreamRes.body?.cancel()
        } catch {
          // ignore
        }
        info.usage_unsupported = true
        upstreamRes = await chatWithAuth(plainBodyBuf, signal)
      }
    } catch (err) {
      res.removeListener('close', onClose)
      if (clientAbort.signal.aborted) {
        info.status = 499
        info.error = '客户端已取消'
        return info
      }
      const { status, message } = mapUpstreamFailure(err)
      sendOpenAIError(res, status, message, status === 401 ? 'authentication_error' : 'upstream_error')
      info.status = status
      info.error = message
      return info
    }

    info.status = upstreamRes.status
    const contentType = upstreamRes.headers.get('content-type') || ''

    if (!upstreamRes.ok) {
      const text = await readLimitedText(upstreamRes, 1024 * 1024)
      res.writeHead(upstreamRes.status, forwardHeaders(upstreamRes.headers))
      res.end(text)
      res.removeListener('close', onClose)
      try {
        const body = JSON.parse(text)
        info.error = trimText(body?.error?.message || body?.error || text)
      } catch {
        info.error = trimText(text)
      }
      return info
    }

    if (contentType.includes('text/event-stream') && upstreamRes.body) {
      res.writeHead(upstreamRes.status, forwardHeaders(upstreamRes.headers, {
        'Content-Type': 'text/event-stream; charset=utf-8',
      }))
      const tap = createTailTap(16 * 1024)
      streamTap = tap
      const reader = upstreamRes.body.getReader()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunk = Buffer.from(value)
          tap.push(chunk)
          const ok = await writeChunk(res, chunk)
          if (!ok) {
            // 下游断开：上游已给出 finish_reason 说明生成已完成，读完收尾仅为拿到 usage
            if (FINISH_RE.test(tap.text())) {
              info.finished_before_close = true
              await drainRemainder(reader, tap)
            } else {
              info.status = 499
              info.error = '客户端已取消'
              try {
                await reader.cancel()
              } catch {
                // ignore
              }
            }
            break
          }
          info.sent_bytes = (info.sent_bytes || 0) + chunk.length
        }
        if (!res.writableEnded) res.end()
      } catch (err) {
        if (clientGone) {
          if (FINISH_RE.test(tap.text())) {
            info.finished_before_close = true
          } else {
            info.status = 499
            info.error = '客户端已取消'
          }
        } else {
          info.error = err.message
        }
        if (!res.writableEnded) res.destroy()
      } finally {
        res.removeListener('close', onClose)
      }
      info.usage = extractUsageFromText(tap.text())
      if (!info.usage) {
        info.usage_missing = true
        info.usage_raw = usageSnippet(tap.text())
      }
      return info
    }

    const buf = Buffer.from(await upstreamRes.arrayBuffer())
    res.writeHead(upstreamRes.status, forwardHeaders(upstreamRes.headers))
    res.end(buf)
    res.removeListener('close', onClose)
    try {
      const json = JSON.parse(buf.toString('utf8'))
      if (json?.usage) {
        info.usage = {
          input: json.usage.prompt_tokens ?? null,
          output: json.usage.completion_tokens ?? null,
          total: json.usage.total_tokens ?? null,
        }
      }
      if (json?.error) info.error = trimText(json.error?.message || json.error)
    } catch {
      // non-JSON body: keep as-is
    }
    return info
  }

  async function handleMessages({ req, res, rawBody }) {
    const info = {
      protocol: 'anthropic',
      endpoint: '/v1/messages',
      stream: false,
      model: null,
      status: 0,
      usage: null,
      error: null,
    }

    let body
    try {
      body = JSON.parse(rawBody.toString('utf8'))
    } catch {
      sendAnthropicError(res, 400, '请求体不是合法 JSON', 'invalid_request_error')
      info.status = 400
      info.error = 'invalid_json'
      return info
    }

    let models = null
    try {
      models = await upstream.listModels()
    } catch {
      // 模型列表不可用时按默认模型兜底
    }
    const modelIds = models?.map((model) => model.id) ?? null
    const fallback = config.defaultModel || models?.[0]?.id || ''
    const { openaiBody, requestedModel, model } = anthropicToOpenAI(body, {
      defaultModel: fallback,
      modelIds,
    })
    info.model = model || requestedModel
    info.requested_model = requestedModel || null
    info.stream = Boolean(openaiBody.stream)
    if (openaiBody.stream) openaiBody.stream_options = { include_usage: true }

    const clientAbort = new AbortController()
    let clientGone = false
    const onClose = () => {
      if (!res.writableEnded) {
        clientGone = true
        clientAbort.abort()
      }
    }
    res.on('close', onClose)
    const signal = AbortSignal.any([clientAbort.signal, AbortSignal.timeout(config.streamTimeoutMs)])

    let upstreamRes
    try {
      upstreamRes = await chatWithAuth(Buffer.from(JSON.stringify(openaiBody)), signal)
    } catch (err) {
      res.removeListener('close', onClose)
      if (clientAbort.signal.aborted) {
        info.status = 499
        info.error = '客户端已取消'
        return info
      }
      const { status, message } = mapUpstreamFailure(err)
      sendAnthropicError(res, status, message, anthropicErrorType(status))
      info.status = status
      info.error = message
      return info
    }

    info.status = upstreamRes.status

    if (!upstreamRes.ok) {
      const text = await readLimitedText(upstreamRes, 1024 * 1024)
      let message = text.trim() || `上游请求失败（HTTP ${upstreamRes.status}）`
      try {
        const parsed = JSON.parse(text)
        message = parsed?.error?.message || parsed?.error || parsed?.message || message
      } catch {
        // keep raw text
      }
      res.removeListener('close', onClose)
      sendAnthropicError(res, upstreamRes.status, trimText(message, 1000), anthropicErrorType(upstreamRes.status))
      info.error = trimText(message)
      return info
    }

    if (openaiBody.stream && upstreamRes.body) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      let closed = false
      let chain = Promise.resolve()
      const writeEvent = (event, data) => {
        chain = chain.then(async () => {
          if (closed) return
          const ok = await writeChunk(res, Buffer.from(formatSSE(event, data)))
          if (!ok) {
            closed = true
            throw new Error('客户端已取消')
          }
        }).catch(() => {
          closed = true
        })
      }
      const translator = createAnthropicStreamTranslator({
        model: requestedModel || model,
        thinkingExpose: config.thinkingExpose,
        emit: writeEvent,
      })
      const parser = createSSEParser((event) => {
        if (closed) return
        if (event.data === '[DONE]') {
          translator.finish()
          return
        }
        try {
          translator.feed(JSON.parse(event.data))
        } catch {
          // 跳过坏行
        }
      })
      const reader = upstreamRes.body.getReader()
      try {
        while (!closed) {
          const { done, value } = await reader.read()
          if (done) break
          parser.feed(Buffer.from(value))
        }
        if (!closed) {
          parser.end()
          translator.finish()
          await chain
          if (!res.writableEnded) res.end()
        }
      } catch (err) {
        translator.fail(clientGone ? '客户端已取消' : err.message)
        await chain
        if (!res.writableEnded) res.end()
      } finally {
        res.removeListener('close', onClose)
      }
      // 下游提前断开：标记为取消（499），不按错误统计
      if (closed || clientGone) {
        info.status = 499
        info.error = '客户端已取消'
      }
      info.usage = {
        input: translator.usage.input_tokens,
        output: translator.usage.output_tokens,
      }
      return info
    }

    const json = await upstreamRes.json().catch(() => null)
    res.removeListener('close', onClose)
    if (!json) {
      sendAnthropicError(res, 502, '上游响应不是合法 JSON')
      info.status = 502
      info.error = 'invalid_upstream_json'
      return info
    }
    const anthropicMessage = openAIToAnthropic(json, {
      model: requestedModel || undefined,
      thinkingExpose: config.thinkingExpose,
    })
    sendJson(res, 200, anthropicMessage)
    info.usage = {
      input: anthropicMessage.usage.input_tokens,
      output: anthropicMessage.usage.output_tokens,
    }
    return info
  }

  function handleCountTokens({ res, rawBody }) {
    let body
    try {
      body = JSON.parse(rawBody.toString('utf8'))
    } catch {
      sendAnthropicError(res, 400, '请求体不是合法 JSON', 'invalid_request_error')
      return
    }
    sendJson(res, 200, { input_tokens: estimateTokens(body) })
  }

  return { handleModels, handleChat, handleMessages, handleCountTokens }
}
