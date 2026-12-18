export interface AdminUser {
  id: number
  username: string
  nickname?: string
}

export interface UpstreamProfile {
  id: number
  username: string
  nickname: string
  alias: string
  position: string
  role: string
  org_id: number
}

export interface UpstreamQuota {
  plan_name: string
  subscription_status: string
  has_paid_credits: boolean
  credits_limit: number
  credits_used: number
  credits_remaining: number
}

export interface UpstreamAccount {
  profile: UpstreamProfile | null
  quota: UpstreamQuota | null
}

export interface Session {
  user: AdminUser
  expires_at: number
  instance_id: string
}

/** 管理后台登录态探测：账号密码体系，与企业微信扫码无关 */
export interface AdminAuthState {
  setup_required: boolean
  authenticated: boolean
}

export interface AdminAuthResult {
  user: AdminUser
  expires_at: number
}

export interface UpstreamStatus {
  configured: boolean
  status: 'not_configured' | 'none' | 'needs_login' | 'active' | string
  user: AdminUser | null
  obtained_at: number | null
  last_refresh_at: number | null
  access_expires_at: number | null
  refresh_expires_at: number | null
  refresh_expires_is_estimate: boolean
  last_refresh_error: string | null
  refreshing: boolean
  next_allowed_at: number | null
}

export interface Health {
  ok: boolean
  uptime_s: number
  upstream: {
    configured: boolean
    status: string
    access_expires_at: number | null
  }
}

export interface AdminStatus extends UpstreamStatus {
  version: string
  instance_id: string
  lan_urls: string[]
  tenant_count: number
  uptime_s: number
  started_at: number
}

export interface Tenant {
  id: string
  name: string
  note: string
  key: string
  key_prefix: string
  enabled: boolean
  created_at: number
  last_used_at: number | null
  request_count: number
}

export interface TenantTokens {
  input: number
  output: number
  total: number
}

export interface TenantModelUsage {
  id: string
  count: number
}

export interface TenantProtocolUsage {
  openai: number
  anthropic: number
}

/** 基于内存日志窗口（最多 500 条）的租户调用聚合，服务重启后清零 */
export interface TenantStats {
  window: number
  requests: number
  errors: number
  error_rate: number
  avg_duration_ms: number
  tokens: TenantTokens
  models: TenantModelUsage[]
  protocols: TenantProtocolUsage
  last_at: number | null
  recent: LogEntry[]
}

export interface TenantDetail {
  tenant: Tenant
  stats: TenantStats
}

export interface Model {
  id: string
  name: string
  provider: string
}

export interface Usage {
  input?: number
  output?: number
}

export interface LogEntry {
  seq: number
  at: number
  tenant: string
  tenant_id: string
  protocol: string
  endpoint: string
  model: string
  stream: boolean
  status: number
  duration_ms: number
  usage: Usage | null
  error: string | null
  model_fallback: boolean
}

export interface LogPage {
  entries: LogEntry[]
  next_seq: number
}

export interface AuthBegin {
  attempt_id: string
  auth_url: string
  expires_in: number
  mode?: 'embed' | 'popup'
  qr_data_url?: string | null
}

export interface AuthAttempt {
  status: 'pending' | 'approved' | 'expired' | 'error' | string
  user: AdminUser | null
  error: string | null
}
