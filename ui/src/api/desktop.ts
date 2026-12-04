export interface DesktopSettings {
  upstreamBaseUrl: string
  host: string
  port: number
  theme: 'system' | 'light' | 'dark'
}

export interface DesktopInfo {
  version: string
  platform: string
  dataDir: string
  logsDir: string
  serviceUrl: string
}

export interface ServiceEvent {
  type: 'crashed' | 'restarted'
  status: {
    running: boolean
    url: string
    port: number
    pid: number | null
    exitCode: number | null
  }
}

export interface DesktopBridge {
  getInfo: () => Promise<DesktopInfo>
  getSettings: () => Promise<DesktopSettings>
  saveSettings: (settings: DesktopSettings) => Promise<DesktopSettings>
  restartService: () => Promise<ServiceEvent['status']>
  openExternal: (url: string) => Promise<boolean>
  onServiceEvent: (callback: (event: ServiceEvent) => void) => () => void
}

declare global {
  interface Window {
    desktop: DesktopBridge
  }
}

/**
 * 浏览器直接访问（例如局域网内打开 http://<host>:9100）没有 preload 注入的 bridge，
 * 这里提供最小降级实现：只读信息返回占位值，依赖主进程的操作明确报错。
 */
const webFallback: DesktopBridge = {
  getInfo: async () => ({
    version: '—',
    platform: 'web',
    dataDir: '—',
    logsDir: '—',
    serviceUrl: window.location.origin,
  }),
  getSettings: async () => ({ upstreamBaseUrl: '', host: '', port: 0, theme: 'system' }),
  saveSettings: async () => {
    throw new Error('请在桌面客户端中修改服务配置')
  },
  restartService: async () => {
    throw new Error('请在桌面客户端中重启中转服务')
  },
  openExternal: async (url) => {
    window.open(url, '_blank', 'noopener,noreferrer')
    return true
  },
  onServiceEvent: () => () => {},
}

export const desktop = (): DesktopBridge => window.desktop ?? webFallback
