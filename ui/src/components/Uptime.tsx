import { useEffect, useState } from 'react'

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  if (minutes > 0) return `${minutes} 分钟`
  return `${total} 秒`
}

export function Uptime({ startedAt, fallback = '—' }: { startedAt?: number | null; fallback?: string }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!startedAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])

  if (!startedAt) return <>{fallback}</>
  return <>{formatUptime((now - startedAt) / 1000)}</>
}
