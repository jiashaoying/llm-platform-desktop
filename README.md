# LLM Platform Desktop

[![CI](https://github.com/jiashaoying/llm-platform-desktop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jiashaoying/llm-platform-desktop/actions/workflows/ci.yml)
[![Release](https://github.com/jiashaoying/llm-platform-desktop/actions/workflows/release.yml/badge.svg)](https://github.com/jiashaoying/llm-platform-desktop/actions/workflows/release.yml)

![Electron](https://img.shields.io/badge/Electron-30-47848F?logo=electron&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=0B1C2A)
![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-06B6D4?logo=tailwindcss&logoColor=white)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-2F74C0)
[![License](https://img.shields.io/badge/license-MIT-3DA639)](./LICENSE)

> 大模型中转服务的桌面端：企业微信登录连接公司本地大模型，按租户签发 API Key，局域网内即取即用。

`LLM Platform Desktop` 把公司自建的大模型中转服务做成 macOS / Windows 桌面应用：启动即在后台运行同源托管的服务与管控台，用企业微信扫码登录公司本地大模型平台，再按租户为内部客户端签发独立的 `sk-lap-…` Key。

不需要 Docker、数据库或反向代理——内置中转服务只使用 Node 内置模块，配置与令牌写入系统用户数据目录，安装包本身保持只读。

适合这些场景：

- 公司已有本地大模型平台，且只允许通过企业微信授权访问；
- 需要按团队或成员拆分凭证与调用记录，共用一个上游账号；
- 不想为了内部共享再单独维护一台中转服务器和域名。

## 核心特性

- **开箱即用**：安装包自带完整的 Node 中转服务与已构建好的界面，双击启动即可，无需额外部署。
- **两套独立鉴权**：管理后台用账号密码（首次启动时初始化），只管 `/api/admin/*`；连接上游走企业微信扫码登录，只用于获取上游令牌。扫码失败或二维码过期不会把后台踢下线，退出后台也不影响已建立的上游连接。
- **令牌自动续期**：企业微信授权后令牌落盘本机，到期前自动续期，也可在概览页手动续期或一键断开。
- **租户管理**：按团队或成员创建租户，为每个租户签发、轮换、停用独立的 `sk-lap-…` Key，列表默认打码，仅在主动点击时显示或复制。
- **可观测**：上游模型列表与增量请求日志，3 秒刷新，窗口失焦时暂停。
- **双协议兼容**：支持 OpenAI 与 Anthropic 两套接口与鉴权头，客户端无需改造代码。

## 下载安装

安装包发布在 [GitHub Releases](https://github.com/jiashaoying/llm-platform-desktop/releases)。

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| macOS | `LLM.Platform.Desktop-<版本>-arm64.dmg` | 仅 Apple 芯片（arm64），不支持 Intel |
| Windows | `LLM.Platform.Desktop.Setup.<版本>.exe` | Windows 10 / 11（x64），NSIS 安装包 |

安装包**未做代码签名**，首次运行时系统会拦截：

- macOS：右键点击应用选择「打开」，或执行
  `xattr -dr com.apple.quarantine "/Applications/LLM Platform Desktop.app"`；
- Windows：SmartScreen 提示中选择「更多信息 → 仍要运行」。

首次使用需要：

1. 在「设置」中填写**上游平台地址**；
2. 初始化**管理员账号与密码**（密码以 scrypt 加盐哈希保存在本机状态文件）；
3. 进入「上游连接」发起扫码，用企业微信扫码并在手机端确认；
4. 状态变为「上游已连接」后，在「租户管理」创建租户与 Key。

## 使用

| 页面 | 能力 |
| --- | --- |
| 服务概览 | 上游状态、令牌到期时间、运行时长、局域网访问地址与租户概况；可手动续期 |
| 上游连接 | 支持页面内嵌企业微信二维码扫码，下方保留新窗口登录入口；二维码倒计时与授权状态实时更新，已连接时可一键断开并停止续期 |
| 租户管理 | 创建、改名、启停、轮换、删除租户 Key，列表默认打码，仅在主动点击时显示或复制 |
| 模型与日志 | 上游模型列表与增量请求日志，3 秒刷新，窗口失焦时暂停 |
| 设置 | 上游平台地址、监听地址与端口、界面主题、管理密码；查看应用版本与数据目录 |

忘记管理密码见 [docs/admin-password-reset.md](docs/admin-password-reset.md)。

## 客户端接入

默认监听 `0.0.0.0:9100`。若端口被占用，桌面端会自动改用 `9101-9200` 中的可用端口，实际地址以「服务概览」页显示为准。

Anthropic 兼容：

```bash
export ANTHROPIC_BASE_URL=http://<host>:9100
export ANTHROPIC_AUTH_TOKEN=sk-lap-...
```

OpenAI 兼容：

```bash
curl http://<host>:9100/v1/chat/completions \
  -H "Authorization: Bearer sk-lap-..." \
  -H "Content-Type: application/json" \
  -d '{"model":"<上游模型名>","messages":[{"role":"user","content":"你好"}]}'
```

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/v1/chat/completions` | OpenAI 兼容 |
| POST | `/v1/messages` | Anthropic 兼容 |
| POST | `/v1/messages/count_tokens` | Anthropic token 计数 |
| GET | `/v1/models` | 上游模型列表 |

同时支持省略 `/v1` 前缀的别名路径（如 `/chat/completions`）。鉴权可用 `Authorization: Bearer <key>` 或 `x-api-key: <key>`。

## 配置

首次启动的设置来自 `settings.json`（位于系统用户数据目录，路径见「设置 → 数据与存储」），未配置时回退到环境变量 / `.env.example` 中的值；应用内保存的设置优先级更高。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `UPSTREAM_BASE_URL` | 无 | 公司本地大模型平台地址，首次使用必须配置 |
| `HOST` | `0.0.0.0` | 监听地址，`0.0.0.0` 允许局域网客户端访问 |
| `PORT` | `9100` | 监听端口 |
| `DATA_DIR` | 系统用户数据目录 | 配置、令牌与日志的存放位置 |

环境变量在桌面端由主进程注入服务子进程，不修改安装包内文件；后端全部变量与原 `llm-api-platform` 保持一致。

## 架构

```
Electron 主进程
  ├─ 启动子进程：ELECTRON_RUN_AS_NODE=1 运行 service/server.mjs（零 npm 依赖）
  ├─ BrowserWindow 加载 http://127.0.0.1:<port>/（与 API 同源）
  └─ contextBridge 仅暴露设置、重启服务、打开外链等最小 IPC

React 界面（ui/）→ Vite 构建到 service/public/ → 由中转服务同源托管
中转服务 → 管理后台（账号密码 → admin_session Cookie）
中转服务 → 企业微信扫码认证上游 → 令牌落盘并自动续期
```

同源托管是关键：Cookie（`admin_session`、`admin_bind`）、CSRF 校验、扫码页的 CSP `frame-src` 全部复用原服务，无需任何跨域代理。

## 技术栈

- **桌面容器**：Electron 30，主进程 + preload，渲染进程 `contextIsolation: true`、`nodeIntegration: false`
- **界面**：React 18 + TypeScript 5.6 + Vite 5 + Tailwind CSS 3.4
- **中转服务**：Node.js 内置模块实现，零 npm 依赖，随安装包一起分发
- **打包与发布**：electron-builder 24，GitHub Actions 构建与发布

## 快速开始

环境要求：Node.js >= 20、npm。

```bash
npm install
npm run dev
```

`npm run dev` 会先构建界面，再打开桌面窗口并拉起服务。生产构建与打包：

```bash
npm run build          # tsc + vite build，产物在 dist-electron/ 与 service/public/
npm run dist:mac       # macOS dmg（arm64 / Apple 芯片）
npm run dist:win       # Windows nsis（x64）
npm run dist           # 依次执行上面两个平台
```

> 打包需要数百 MB 磁盘空间（Electron 二进制与 electron-builder 缓存）；在 macOS 上打 Windows 包可能需要 Wine，建议分平台执行，或直接交给 CI。

## 验证

```bash
npm run verify
```

脚本会拉起离线 mock 上游（19100）与中转服务（19101），依次验证：桌面 UI 同源提供、管理后台账号密码登录（初始化 / 错误密码 / 修改密码）、企业微信扫码只连接上游且不签发管理会话、上游状态与模型、租户 CRUD、租户 Key 调用兼容接口。无需真实企业微信账号。

## 常见问题

**macOS 提示应用「已损坏」或无法验证开发者**
安装包未签名。右键点击应用选择「打开」，或执行 `xattr -dr com.apple.quarantine "/Applications/LLM Platform Desktop.app"`。

**Windows 提示「Windows 已保护你的电脑」**
点击「更多信息 → 仍要运行」。这是未签名安装包的 SmartScreen 提示。

**忘记管理密码**
见 [docs/admin-password-reset.md](docs/admin-password-reset.md)。

**扫码失败或二维码过期**
只影响本次上游连接，管理后台不会掉线；重新发起扫码即可。

**端口 9100 被占用**
桌面端会自动选用 `9101-9200` 中的可用端口，实际地址以「服务概览」页为准；也可在「设置」中固定端口。

## 安全

- 渲染进程 `contextIsolation: true`、`nodeIntegration: false`，preload 仅暴露必要的 IPC。
- 窗口导航与外链窗口均受白名单限制：仅允许本地服务、上游 origin 与 `open.work.weixin.qq.com`。
- 上游令牌不出现在任何管理接口响应中；租户 Key 仅在主动点击时显示或复制。
- 管理密码以 scrypt（随机盐）哈希落盘，登录失败按 IP 限频；修改密码会使其他设备的管理会话立即失效。
- 管理会话与企业微信扫码完全解耦：扫码不签发 `admin_session`，扫码接口本身也要求先登录管理后台。
- 状态文件以 0700 目录 / 0600 文件权限写入用户数据目录；日志不记录完整 Key。
- 默认明文 HTTP 监听，仅建议在可信局域网使用；公网请置于 HTTPS 反向代理之后。

## 持续集成与发布

主仓库在 Gitee，[GitHub 仓库](https://github.com/jiashaoying/llm-platform-desktop) 为其镜像；Gitee 的「仓库镜像管理」会把分支与标签同步到 GitHub，由 GitHub Actions 执行流水线。

- 推送到 `main` 或发起 PR：`.github/workflows/ci.yml` 安装依赖、构建（tsc + vite）并运行 `npm run verify`，随后在 macOS / Windows 上打包，产物以 Actions artifacts 保留 14 天，不创建 Release。
- 推送 `v*` 标签：`.github/workflows/release.yml` 以标签号作为版本号打包 macOS（arm64 dmg）与 Windows（x64 nsis），并创建同名 GitHub Release。

发版只需打标签并推送：

```bash
git tag v0.2.0
git push origin v0.2.0
```

依赖版本由 `package-lock.json` 锁定，CI 使用 `npm ci --ignore-scripts` 安装并缓存 npm 依赖（跳过 electron 的二进制下载与 macOS 专有的开发期重签名脚本，打包时由 electron-builder 自行获取 Electron）。镜像同步有约 5 分钟延迟。

## 目录结构

```
electron/   主进程、preload、服务子进程管理、路径与设置
ui/         React + TypeScript + Vite 界面
service/    原样 vendored 的 llm-api-platform（仅替换 public/ 构建产物）
scripts/    图标生成、开发期应用改名、mock 上游端到端验证
docs/       使用帮助文档（如《忘记管理员密码》）
.github/    CI 与 Release 流水线
```

`service/` 中的后端业务代码与原项目完全一致，所有 `/api/admin/*` 与 `/v1/*` 契约保持不变。

## 许可证

[MIT](./LICENSE) © 2026 贾少英
