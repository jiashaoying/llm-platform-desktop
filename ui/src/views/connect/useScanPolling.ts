import { useCallback, useEffect, useRef } from 'react'
import { adminApi } from '../../api/client'
import type { AuthAttempt, AuthBegin } from '../../api/types'

export type ScanOutcome =
  | { kind: 'approved'; attempt: AuthAttempt }
  | { kind: 'failed'; status: 'expired' | 'error'; message: string }

interface UseScanPollingOptions {
  attempt: AuthBegin | null
  active: boolean
  intervalMs?: number
  onOutcome: (outcome: ScanOutcome) => void
}

/**
 * 扫码等待期间的授权状态轮询。
 *
 * 与通用 usePolling 的关键差异：窗口切到后台（document.hidden）时**不暂停**。
 * 扫码需要用户拿手机操作，桌面窗口经常被切走；一旦恢复可见必须立刻补一次检查，
 * 否则界面会一直停在「等待确认」，即使上游早已批准。
 *
 * 返回值是手动检查函数，供「刷新状态」按钮立即触发一次检查。
 */
export function useScanPolling({
  attempt,
  active,
  intervalMs = 1500,
  onOutcome,
}: UseScanPollingOptions): () => Promise<void> {
  const outcomeRef = useRef(onOutcome)
  outcomeRef.current = onOutcome
  const attemptRef = useRef(attempt)
  attemptRef.current = attempt
  const lastCheckAt = useRef(0)
  const failures = useRef(0)

  const check = useCallback(async (): Promise<void> => {
    const current = attemptRef.current
    if (!current) return
    const stamp = Date.now()
    if (stamp - lastCheckAt.current < 250) return
    lastCheckAt.current = stamp

    const result = await adminApi.attempt(current.attempt_id).catch((error) => {
      console.error('轮询扫码结果失败：', error)
      failures.current += 1
      // 连续失败才认定为错误，避免一次网络抖动就打回重来
      if (failures.current >= 3) {
        outcomeRef.current({
          kind: 'failed',
          status: 'error',
          message: error instanceof Error ? error.message : '无法获取扫码状态',
        })
      }
      return null
    })
    if (!result) return
    failures.current = 0

    if (result.status === 'approved') {
      outcomeRef.current({ kind: 'approved', attempt: result })
    } else if (result.status === 'expired' || result.status === 'error') {
      outcomeRef.current({
        kind: 'failed',
        status: result.status,
        message: result.error || '扫码已失效，请重新发起',
      })
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const tick = async (): Promise<void> => {
      await check()
      if (cancelled) return
      timer = setTimeout(() => void tick(), intervalMs)
    }
    void tick()

    const onWake = (): void => {
      if (!document.hidden) void check()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [active, intervalMs, check])

  return check
}
