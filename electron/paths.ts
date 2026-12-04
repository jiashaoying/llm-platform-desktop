import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

export interface DesktopSettings {
  upstreamBaseUrl: string
  host: string
  port: number
  theme: 'system' | 'light' | 'dark'
}

export interface AppPaths {
  userData: string
  dataDir: string
  logsDir: string
  settingsFile: string
  serviceDir: string
  serviceEntry: string
  uiDir: string
}

export function getPaths(): AppPaths {
  const userData = app.getPath('userData')
  const serviceDir = app.isPackaged
    ? join(process.resourcesPath, 'service')
    : join(app.getAppPath(), 'service')
  return {
    userData,
    dataDir: join(userData, 'data'),
    logsDir: join(userData, 'logs'),
    settingsFile: join(userData, 'settings.json'),
    serviceDir,
    serviceEntry: join(serviceDir, 'server.mjs'),
    uiDir: join(serviceDir, 'public'),
  }
}

function defaultSettings(): DesktopSettings {
  return {
    upstreamBaseUrl: process.env.UPSTREAM_BASE_URL || '',
    host: process.env.HOST || '0.0.0.0',
    port: Number.parseInt(process.env.PORT || '9100', 10) || 9100,
    theme: 'system',
  }
}

export function readSettings(): DesktopSettings {
  const paths = getPaths()
  const defaults = defaultSettings()
  if (!existsSync(paths.settingsFile)) return defaults
  try {
    const saved = JSON.parse(readFileSync(paths.settingsFile, 'utf8')) as Partial<DesktopSettings>
    return {
      upstreamBaseUrl: saved.upstreamBaseUrl ?? defaults.upstreamBaseUrl,
      host: saved.host ?? defaults.host,
      port: Number.parseInt(String(saved.port ?? defaults.port), 10) || defaults.port,
      theme: saved.theme ?? defaults.theme,
    }
  } catch (error) {
    console.error('读取设置失败，使用默认值：', error)
    return defaults
  }
}

export function writeSettings(settings: DesktopSettings): void {
  const paths = getPaths()
  mkdirSync(paths.userData, { recursive: true })
  writeFileSync(paths.settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 })
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => server.close(() => resolve(true)))
    server.listen(port, '127.0.0.1')
  })
}

export async function findFreePort(preferred: number): Promise<number> {
  const candidates = [preferred]
  for (let p = 9101; p <= 9200; p += 1) {
    if (p !== preferred) candidates.push(p)
  }
  for (const port of candidates) {
    if (port > 0 && port < 65536 && await isPortFree(port)) return port
  }
  throw new Error('找不到可用端口（9100-9200 均被占用）')
}
