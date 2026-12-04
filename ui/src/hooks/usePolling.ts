import { useEffect, useRef } from 'react'

export function usePolling(task: () => void | Promise<void>, intervalMs: number, enabled = true): void {
  const taskRef = useRef(task)
  taskRef.current = task

  useEffect(() => {
    if (!enabled) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const run = async (): Promise<void> => {
      if (active && !document.hidden) {
        await Promise.resolve(taskRef.current()).catch((error) => console.error('轮询任务失败：', error))
      }
      if (active) timer = setTimeout(() => void run(), intervalMs)
    }

    void run()
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [intervalMs, enabled])
}
