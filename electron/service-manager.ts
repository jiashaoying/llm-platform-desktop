import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { once } from 'node:events'
import type { DesktopSettings } from './paths.js'
import { findFreePort, getPaths } from './paths.js'

export interface ServiceStatus {
  running: boolean
  url: string
  port: number
  pid: number | null
  exitCode: number | null
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export class ServiceManager {
  private child: ChildProcess | null = null
  private stopping = false
  private status: ServiceStatus = { running: false, url: '', port: 0, pid: null, exitCode: null }

  constructor(
    private settings: DesktopSettings,
    private onCrash: (status: ServiceStatus) => void,
  ) {}

  updateSettings(next: DesktopSettings): void {
    this.settings = next
  }

  getUrl(): string {
    return this.status.url
  }

  getStatus(): ServiceStatus {
    return { ...this.status }
  }

  private log(buffer: Buffer): void {
    const text = buffer.toString('utf8').trimEnd()
    const paths = getPaths()
    mkdirSync(paths.logsDir, { recursive: true })
    appendFileSync(`${paths.logsDir}/service.log`, `${text}\n`)
    console.log(`[service] ${text}`)
  }

  async start(): Promise<ServiceStatus> {
    if (this.child && this.child.exitCode === null) return this.getStatus()

    const paths = getPaths()
    const port = await findFreePort(this.settings.port)
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      UPSTREAM_BASE_URL: this.settings.upstreamBaseUrl,
      HOST: this.settings.host,
      PORT: String(port),
      DATA_DIR: paths.dataDir,
      COOKIE_SECURE: '0',
    }
    const child = spawn(process.execPath, [paths.serviceEntry], {
      cwd: paths.serviceDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.child = child
    child.stdout?.on('data', (chunk: Buffer) => this.log(chunk))
    child.stderr?.on('data', (chunk: Buffer) => this.log(chunk))
    child.on('exit', (code) => {
      const status: ServiceStatus = {
        running: false,
        url: this.status.url,
        port,
        pid: null,
        exitCode: code,
      }
      this.status = status
      if (!this.stopping) {
        console.error(`中转服务意外退出，退出码 ${code}`)
        this.onCrash(status)
      }
    })

    const url = `http://127.0.0.1:${port}`
    const backoff = [200, 300, 500, 800, 1000, 1000, 1000, 1000, 1000, 1000]
    for (const wait of backoff) {
      await delay(wait)
      if (child.exitCode !== null) throw new Error(`中转服务启动失败，退出码 ${child.exitCode}，请查看日志`)
      try {
        const response = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(1200) })
        if (response.ok) {
          this.status = { running: true, url, port, pid: child.pid ?? null, exitCode: null }
          return this.getStatus()
        }
      } catch (error) {
        console.error('等待服务就绪：', error)
      }
    }
    throw new Error('中转服务启动超时，请查看日志目录中的 service.log')
  }

  async stop(): Promise<void> {
    this.stopping = true
    const child = this.child
    this.child = null
    if (!child || child.exitCode !== null) {
      this.stopping = false
      return
    }
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), delay(3000)])
    if (child.exitCode === null) child.kill('SIGKILL')
    this.status = { ...this.status, running: false, pid: null }
    this.stopping = false
  }

  async restart(): Promise<ServiceStatus> {
    await this.stop()
    return this.start()
  }
}
