import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export function parseDotEnv(text) {
  const out = {}
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

function readDotEnv(rootDir) {
  try {
    return parseDotEnv(readFileSync(join(rootDir, '.env'), 'utf8'))
  } catch {
    return {}
  }
}

function readVersion(rootDir) {
  try {
    return JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const toInt = (value, fallback) => {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) ? n : fallback
}

const toBool = (value, fallback) => {
  if (value === undefined || value === '') return fallback
  return /^(1|true|yes|on)$/i.test(value)
}

export function loadConfig({ rootDir = ROOT, env = process.env } = {}) {
  const dotenv = readDotEnv(rootDir)
  const get = (key) => (env[key] !== undefined && env[key] !== '' ? env[key] : dotenv[key])

  let upstreamBaseUrl = String(get('UPSTREAM_BASE_URL') || '').trim().replace(/\/+$/, '')
  let upstreamOrigin = ''
  if (upstreamBaseUrl) {
    try {
      upstreamOrigin = new URL(upstreamBaseUrl).origin
    } catch {
      upstreamBaseUrl = ''
    }
  }

  const dataDirRaw = get('DATA_DIR')
  return {
    rootDir,
    version: readVersion(rootDir),
    host: get('HOST') || '0.0.0.0',
    port: toInt(get('PORT'), 9100),
    upstreamBaseUrl,
    upstreamOrigin,
    defaultModel: String(get('DEFAULT_MODEL') || '').trim(),
    modelFallback: toBool(get('MODEL_FALLBACK'), true),
    refreshTickMs: toInt(get('REFRESH_TICK_MS'), 60_000),
    refreshSkewMs: toInt(get('REFRESH_SKEW_MS'), 600_000),
    refreshTtlMs: toInt(get('REFRESH_TTL_MS'), 604_800_000),
    refreshBackoffMaxMs: toInt(get('REFRESH_BACKOFF_MAX_MS'), 300_000),
    adminSessionTtlMs: toInt(get('ADMIN_SESSION_TTL_MS'), 604_800_000),
    maxBodyBytes: toInt(get('MAX_BODY_BYTES'), 33_554_432),
    upstreamTimeoutMs: toInt(get('UPSTREAM_TIMEOUT_MS'), 20_000),
    streamTimeoutMs: toInt(get('STREAM_TIMEOUT_MS'), 600_000),
    thinkingExpose: toBool(get('THINKING_EXPOSE'), true),
    cookieSecure: toBool(get('COOKIE_SECURE'), false),
    enableCors: toBool(get('ENABLE_CORS'), false),
    dataDir: dataDirRaw ? resolve(rootDir, dataDirRaw) : join(rootDir, 'data'),
    modelsCacheMs: 300_000,
    ssoFrameOrigin: 'https://open.work.weixin.qq.com',
  }
}
