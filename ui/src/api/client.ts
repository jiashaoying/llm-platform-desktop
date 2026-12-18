import type {
  AdminAuthResult,
  AdminAuthState,
  AuthAttempt,
  AuthBegin,
  Health,
  LogPage,
  Model,
  Session,
  AdminStatus,
  Tenant,
  TenantDetail,
  UpstreamAccount,
} from './types'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, headers, ...rest } = options
  const init: RequestInit = {
    credentials: 'same-origin',
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  }
  if (body !== undefined) init.body = JSON.stringify(body)

  const response = await fetch(path, init)
  const payload = await response.json().catch((error) => {
    console.error('解析响应失败：', error)
    return null
  })
  if (!response.ok) {
    throw new ApiError(response.status, String(payload?.error || `请求失败（HTTP ${response.status}）`))
  }
  return payload as T
}

export const adminApi = {
  health: () => api<Health>('/healthz'),
  session: () => api<Session>('/api/admin/session'),
  status: () => api<AdminStatus>('/api/admin/status'),
  models: () => api<{ models: Model[] }>('/api/admin/models'),
  account: () => api<UpstreamAccount>('/api/admin/upstream/account'),
  logs: (after: number) => api<LogPage>(`/api/admin/logs?after=${after}`),
  clearLogs: () => api<{ ok: boolean; next_seq: number }>('/api/admin/logs/clear', { method: 'POST' }),
  tenants: () => api<{ tenants: Tenant[] }>('/api/admin/tenants'),
  tenantDetail: (id: string) => api<TenantDetail>(`/api/admin/tenants/${encodeURIComponent(id)}`),
  createTenant: (body: { name: string; note: string }) =>
    api<{ tenant: Tenant }>('/api/admin/tenants', { method: 'POST', body }),
  updateTenant: (id: string, body: Partial<Pick<Tenant, 'name' | 'note' | 'enabled'>>) =>
    api<{ tenant: Tenant }>(`/api/admin/tenants/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  deleteTenant: (id: string) =>
    api<{ ok: boolean }>(`/api/admin/tenants/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  rotateTenant: (id: string) =>
    api<{ tenant: Tenant }>(`/api/admin/tenants/${encodeURIComponent(id)}/rotate`, { method: 'POST' }),
  renew: () => api<{ ok: boolean }>('/api/admin/renew', { method: 'POST' }),
  disconnect: () => api<{ ok: boolean }>('/api/admin/upstream/disconnect', { method: 'POST' }),
  logout: () => api<{ ok: boolean }>('/api/admin/auth/logout', { method: 'POST' }),
  authState: () => api<AdminAuthState>('/api/admin/auth/state'),
  setupAdmin: (body: { username: string; password: string }) =>
    api<AdminAuthResult>('/api/admin/auth/setup', { method: 'POST', body }),
  login: (body: { username: string; password: string }) =>
    api<AdminAuthResult>('/api/admin/auth/login', { method: 'POST', body }),
  changePassword: (body: { current_password: string; new_password: string }) =>
    api<{ ok: boolean }>('/api/admin/auth/password', { method: 'POST', body }),
  beginAuth: (mode?: 'embed' | 'popup') =>
    api<AuthBegin>('/api/admin/auth/begin', { method: 'POST', body: mode ? { mode } : {} }),
  attempt: (attemptId: string) =>
    api<AuthAttempt>(`/api/admin/auth/attempt?attempt=${encodeURIComponent(attemptId)}`),
}
