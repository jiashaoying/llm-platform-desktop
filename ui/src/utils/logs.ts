import type { Tone } from '../components/primitives'

/** 下游客户端提前断开时中转服务记录的伪状态码 */
export const CLIENT_CANCELLED_STATUS = 499

export function isClientCancelled(status: number): boolean {
  return status === CLIENT_CANCELLED_STATUS
}

export function isFailedStatus(status: number): boolean {
  return status >= 400 && !isClientCancelled(status)
}

export function logStatusTone(status: number): Tone {
  if (isClientCancelled(status)) return 'neutral'
  return status < 400 ? 'success' : 'danger'
}

export function logStatusLabel(status: number): string {
  return isClientCancelled(status) ? '已取消' : String(status)
}
