import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

export const KEY_PREFIX = 'sk-lap-'
export const KEY_PATTERN = /^sk-lap-[A-Za-z0-9_-]{43}$/

export function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  } catch {
    return false
  }
}

export function generateTenantKey() {
  const key = KEY_PREFIX + randomBytes(32).toString('base64url')
  return { key, keyHash: sha256Hex(key), keyPrefix: key.slice(0, KEY_PREFIX.length + 4) }
}

export function createTenant(state, { name, note = '' }, now = Date.now()) {
  const { key, keyHash, keyPrefix } = generateTenantKey()
  const tenant = {
    id: 't_' + randomUUID(),
    name,
    note,
    key,
    key_hash: keyHash,
    key_prefix: keyPrefix,
    enabled: true,
    created_at: now,
    last_used_at: null,
    request_count: 0,
  }
  state.tenants.push(tenant)
  return tenant
}

export function rotateTenantKey(tenant) {
  const { key, keyHash, keyPrefix } = generateTenantKey()
  tenant.key = key
  tenant.key_hash = keyHash
  tenant.key_prefix = keyPrefix
  return tenant
}

export function findTenantByKey(state, rawKey) {
  if (typeof rawKey !== 'string' || rawKey === '') return undefined
  const hash = sha256Hex(rawKey)
  let matched
  for (const tenant of state.tenants) {
    if (safeEqualHex(tenant.key_hash, hash)) matched = tenant
  }
  if (!matched || !matched.enabled) return undefined
  return matched
}

export function touchTenant(tenant, now = Date.now()) {
  tenant.last_used_at = now
  tenant.request_count = (tenant.request_count || 0) + 1
}
