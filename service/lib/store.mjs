import { chmod, mkdir, open, readFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export function defaultState(now = Date.now()) {
  return {
    version: 1,
    meta: { created_at: now, updated_at: now, instance_id: randomUUID() },
    upstream: null,
    admin: { credential: null, sessions: [], grants: [] },
    tenants: [],
  }
}

export async function createStore({ file, debounceMs = 150, log = () => {} }) {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700).catch(() => {})

  let state
  try {
    const raw = await readFile(file, 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.version !== 1) {
      throw new Error(`state 文件版本不受支持（期望 1，实际 ${parsed?.version}）：${file}`)
    }
    state = parsed
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      state = defaultState()
    } else {
      throw err
    }
  }

  state.meta ??= defaultState().meta
  state.admin ??= { credential: null, sessions: [], grants: [] }
  // 旧版本的管理会话由企业微信扫码签发，与账号密码体系不兼容，升级后统一失效
  if (!Object.prototype.hasOwnProperty.call(state.admin, 'credential')) {
    state.admin.credential = null
    state.admin.sessions = []
    state.admin.grants = []
  }
  state.admin.sessions ??= []
  state.admin.grants ??= []
  state.tenants ??= []

  let timer = null
  let queue = Promise.resolve()
  let lazyDirty = false

  async function doWrite() {
    state.meta.updated_at = Date.now()
    const tmp = `${file}.tmp`
    const data = JSON.stringify(state, null, 2)
    const fh = await open(tmp, 'w', 0o600)
    try {
      await fh.writeFile(data, 'utf8')
      await fh.sync()
    } finally {
      await fh.close()
    }
    await rename(tmp, file)
    lazyDirty = false
  }

  function schedule() {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      flush().catch((err) => log(`state 持久化失败：${err.message}`))
    }, debounceMs)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    const run = queue.catch(() => {}).then(() => doWrite())
    queue = run.catch(() => {})
    return run
  }

  function get() {
    return state
  }

  function mutate(fn, { flush: flushNow = false, lazy = false } = {}) {
    fn(state)
    state.meta.updated_at = Date.now()
    if (lazy) lazyDirty = true
    else schedule()
    if (flushNow) return flush()
    return undefined
  }

  function touch() {
    lazyDirty = true
  }

  async function flushIfDirty() {
    if (lazyDirty) await flush()
  }

  return { get, mutate, touch, flush, flushIfDirty }
}
