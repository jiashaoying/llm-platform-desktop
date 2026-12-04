import { contextBridge, ipcRenderer } from 'electron'
import type { ServiceStatus } from './service-manager.js'
import type { DesktopSettings } from './paths.js'

export interface ServiceEvent {
  type: 'crashed' | 'restarted'
  status: ServiceStatus
}

export interface DesktopBridge {
  getInfo: () => Promise<{
    version: string
    platform: string
    dataDir: string
    logsDir: string
    serviceUrl: string
  }>
  getSettings: () => Promise<DesktopSettings>
  saveSettings: (settings: DesktopSettings) => Promise<DesktopSettings>
  restartService: () => Promise<ServiceStatus>
  openExternal: (url: string) => Promise<boolean>
  onServiceEvent: (callback: (event: ServiceEvent) => void) => () => void
}

const bridge: DesktopBridge = {
  getInfo: () => ipcRenderer.invoke('desktop:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  restartService: () => ipcRenderer.invoke('service:restart'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  onServiceEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ServiceEvent): void => callback(payload)
    ipcRenderer.on('service:event', listener)
    return () => ipcRenderer.removeListener('service:event', listener)
  },
}

contextBridge.exposeInMainWorld('desktop', bridge)
