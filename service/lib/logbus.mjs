export function createLogBus({ capacity = 500 } = {}) {
  const entries = []
  let seq = 0

  function add(entry) {
    seq += 1
    const item = { seq, at: Date.now(), ...entry }
    entries.push(item)
    if (entries.length > capacity) entries.splice(0, entries.length - capacity)
    return item
  }

  function list({ after = 0, limit = 100 } = {}) {
    const filtered = entries.filter((entry) => entry.seq > after)
    return { entries: filtered.slice(-limit), next_seq: seq }
  }

  /**
   * 清空缓冲区。seq 不回退，保证已经拿到旧游标的客户端不会漏读之后的新日志。
   */
  function clear() {
    entries.length = 0
    return { next_seq: seq }
  }

  /**
   * 按租户聚合内存窗口内的请求日志。窗口固定为当前缓冲区（最多 capacity 条），
   * 服务重启后清零，因此统计不是全生命周期累计。
   */
  function summarize(tenantId, { recent = 20 } = {}) {
    const matched = tenantId ? entries.filter((entry) => entry.tenant_id === tenantId) : []
    const models = new Map()
    const protocols = { openai: 0, anthropic: 0 }
    let errors = 0
    let durationSum = 0
    let input = 0
    let output = 0
    let lastAt = null

    for (const entry of matched) {
      const status = Number(entry.status) || 0
      // 499 是客户端主动取消，不算服务错误
      if (status !== 499 && (status >= 400 || entry.error)) errors += 1
      const duration = Number(entry.duration_ms)
      if (Number.isFinite(duration)) durationSum += duration
      const usage = entry.usage || {}
      if (Number.isFinite(usage.input)) input += usage.input
      if (Number.isFinite(usage.output)) output += usage.output
      if (Number(entry.at) > 0) lastAt = Math.max(lastAt || 0, entry.at)
      if (entry.model) models.set(entry.model, (models.get(entry.model) || 0) + 1)
      if (entry.protocol === 'anthropic') protocols.anthropic += 1
      else if (entry.protocol === 'openai') protocols.openai += 1
    }

    return {
      window: entries.length,
      requests: matched.length,
      errors,
      error_rate: matched.length ? errors / matched.length : 0,
      avg_duration_ms: matched.length ? Math.round(durationSum / matched.length) : 0,
      tokens: { input, output, total: input + output },
      models: [...models.entries()]
        .map(([id, count]) => ({ id, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      protocols,
      last_at: lastAt,
      recent: matched.slice(-recent).reverse(),
    }
  }

  return { add, list, clear, summarize }
}
