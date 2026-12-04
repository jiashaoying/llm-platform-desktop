#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const userData = join(homedir(), 'Library/Application Support/LLM Platform Desktop')
const settings = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
const state = JSON.parse(readFileSync(join(userData, 'data/state.json'), 'utf8'))
const base = settings.upstreamBaseUrl.replace(/\/+$/, '')
const token = state.upstream?.access_token
if (!token) {
  console.log('no access token')
  process.exit(1)
}

const paths = [
  '/api/v1/auth/me', '/api/v1/auth/profile', '/api/v1/auth/user', '/api/v1/auth/info',
  '/api/v1/user/me', '/api/v1/user/info', '/api/v1/user/profile', '/api/v1/user/quota', '/api/v1/user/usage', '/api/v1/user/credits', '/api/v1/user/balance',
  '/api/v1/agent/me', '/api/v1/agent/profile', '/api/v1/agent/user', '/api/v1/agent/info', '/api/v1/agent/quota', '/api/v1/agent/usage', '/api/v1/agent/credits', '/api/v1/agent/account', '/api/v1/agent/balance',
  '/api/v1/account', '/api/v1/quota', '/api/v1/usage', '/api/v1/credits', '/api/v1/balance', '/api/v1/me', '/api/v1/profile',
  '/openapi.json', '/api/docs', '/swagger.json',
]

function redact(value, depth = 0) {
  if (depth > 3) return '…'
  if (Array.isArray(value)) return value.slice(0, 3).map((item) => redact(item, depth + 1))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (/token|secret|password|key/i.test(key)) out[key] = '[redacted]'
      else out[key] = redact(item, depth + 1)
    }
    return out
  }
  return value
}

for (const path of paths) {
  try {
    const response = await fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    })
    const text = await response.text()
    let preview = text.slice(0, 120).replace(/\s+/g, ' ')
    if (response.ok && text.trim().startsWith('{')) {
      const body = JSON.parse(text)
      preview = JSON.stringify(redact(body)).slice(0, 400)
    }
    console.log(`${response.status} ${path} :: ${preview}`)
  } catch (error) {
    console.log(`ERR ${path} :: ${error.message}`)
  }
}
