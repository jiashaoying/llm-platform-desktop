import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPaths, readSettings, writeSettings, type DesktopSettings } from './paths.js'
import { ServiceManager, type ServiceStatus } from './service-manager.js'
import type { ServiceEvent } from './preload.cjs'

const ELECTRON_DIR = dirname(fileURLToPath(import.meta.url))
const APP_NAME = 'LLM Platform Desktop'

app.setName(APP_NAME)
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: `v${app.getVersion()}`,
  version: app.getVersion(),
})
let mainWindow: BrowserWindow | null = null
let service: ServiceManager | null = null
let settings: DesktopSettings
let uiWatcher: FSWatcher | null = null
let quitting = false

function emitServiceEvent(event: ServiceEvent): void {
  mainWindow?.webContents.send('service:event', event)
}

function isAllowedAuthUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return false
    if (url.hostname === 'open.work.weixin.qq.com') return true
    if (!settings?.upstreamBaseUrl) return false
    return url.origin === new URL(settings.upstreamBaseUrl).origin
  } catch (error) {
    console.error('校验扫码窗口地址失败：', error)
    return false
  }
}

function isLocalServiceUrl(raw: string): boolean {
  const base = service?.getUrl()
  if (!base) return false
  try {
    return new URL(raw).origin === new URL(base).origin
  } catch (error) {
    console.error('校验本地服务地址失败：', error)
    return false
  }
}

function applyNavigationGuard(win: BrowserWindow): void {
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`页面加载失败：${code} ${description}`)
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('data:') || url === 'about:blank') return
    if (!isLocalServiceUrl(url) && !isAllowedAuthUrl(url)) {
      event.preventDefault()
      console.error('已拦截非法导航：', url)
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedAuthUrl(url)) {
      console.error('已拦截未授权的外部窗口：', url)
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 520,
        height: 760,
        minWidth: 420,
        minHeight: 560,
        autoHideMenuBar: true,
        webPreferences: {
          preload: join(ELECTRON_DIR, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
        title: '企业微信扫码登录',
      },
    }
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#F8FAFC',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(ELECTRON_DIR, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function watchUi(): void {
  const paths = getPaths()
  let timer: NodeJS.Timeout | null = null
  try {
    uiWatcher = watch(paths.uiDir, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => mainWindow?.reload(), 400)
    })
  } catch (error) {
    console.error('监听界面目录失败：', error)
  }
}

function registerIpc(): void {
  ipcMain.handle('desktop:info', () => {
    const paths = getPaths()
    return {
      version: app.getVersion(),
      platform: process.platform,
      dataDir: paths.dataDir,
      logsDir: paths.logsDir,
      serviceUrl: service?.getUrl() ?? '',
    }
  })

  ipcMain.handle('settings:get', () => ({ ...settings }))

  ipcMain.handle('settings:save', async (_event, next: DesktopSettings) => {
    const previous = { ...settings }
    const raw = String(next.upstreamBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 512)
    let upstreamBaseUrl = ''
    if (raw) {
      try {
        const parsed = new URL(raw)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          upstreamBaseUrl = parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname)
        }
      } catch (error) {
        console.error('上游地址无效：', error)
      }
    }
    settings = {
      upstreamBaseUrl,
      host: /^[0-9a-fA-F:.]+$/.test(String(next.host || '')) || String(next.host || '') === 'localhost'
        ? String(next.host) : '0.0.0.0',
      port: Number.parseInt(String(next.port), 10) || 9100,
      theme: next.theme === 'dark' || next.theme === 'light' ? next.theme : 'system',
    }
    writeSettings(settings)
    service?.updateSettings(settings)
    if (previous.upstreamBaseUrl !== settings.upstreamBaseUrl
      || previous.host !== settings.host
      || previous.port !== settings.port) {
      const status = await service?.restart()
      if (status) emitServiceEvent({ type: 'restarted', status })
    }
    return { ...settings }
  })

  ipcMain.handle('service:restart', async () => {
    const status = await service?.restart()
    if (status) emitServiceEvent({ type: 'restarted', status })
    return status
  })

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:') return false
      await shell.openExternal(parsed.toString())
      return true
    } catch (error) {
      console.error('打开外链失败：', error)
      return false
    }
  })
}

function errorPage(message: string): string {
  const escaped = message.replace(/[<>&"]/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;',
  })[char] || char)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>服务启动失败</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F8FAFC;color:#0F172A;font-family:-apple-system,"PingFang SC",sans-serif}main{max-width:520px;padding:40px;border-radius:20px;background:#fff;box-shadow:0 12px 40px rgba(15,23,42,.08)}h1{font-size:20px}p{color:#64748B;line-height:1.7}button{margin-top:16px;padding:10px 20px;border:0;border-radius:10px;background:#4F46E5;color:#fff;cursor:pointer;font-size:14px}</style></head><body><main><h1>中转服务未能启动</h1><p>${escaped}</p><p>请检查 upstream 地址与端口配置，或查看用户数据目录下的 service.log。</p><button onclick="window.desktop?.restartService().then(function(s){location.href=s.url})">重新启动服务</button></main></body></html>`
}

async function bootstrap(): Promise<void> {
  if (!app.isPackaged && process.platform === 'darwin') {
    app.dock?.setIcon(join(ELECTRON_DIR, '../assets/AppIcon.appiconset/icon_512x512.png'))
  }
  settings = readSettings()
  service = new ServiceManager(settings, (status: ServiceStatus) => emitServiceEvent({ type: 'crashed', status }))
  registerIpc()
  createWindow()
  try {
    const status = await service.start()
    await mainWindow?.loadURL(status.url)
  } catch (error) {
    console.error(error)
    dialog.showErrorBox('服务启动失败', error instanceof Error ? error.message : String(error))
    await mainWindow?.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorPage(error instanceof Error ? error.message : String(error)))}`)
  }
  if (!app.isPackaged) watchUi()
}

app.on('browser-window-created', (_event, win) => applyNavigationGuard(win))

app.whenReady().then(bootstrap).catch((error) => {
  console.error(error)
  app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
    void mainWindow?.loadURL(service?.getUrl() || 'about:blank')
  }
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  quitting = true
  uiWatcher?.close()
  void service?.stop().catch((error) => console.error(error)).finally(() => app.quit())
})
