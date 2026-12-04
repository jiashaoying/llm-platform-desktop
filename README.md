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

把 `llm-api-platform` 的大模型中转能力做成一个桌面客户端：打开应用即在后台启动本地中转服务，用**账号密码登录管理后台**，再在控制台内用**企业微信扫码连接远端大模型平台**，随后局域网客户端可通过 OpenAI / Anthropic 兼容接口接入。

管理后台登录与企业微信扫码是两套**完全独立**的验证体系：

- 管理后台：账号 + 密码（首次启动时初始化），决定能否调用 `/api/admin/*`；
- 上游连接：企业微信扫码，仅用于获取并自动续期上游令牌，决定中转服务能否访问远端模型。

因此扫码失败、二维码过期或主动断开上游，都不会把管理后台踢下线；反之退出管理后台也不会影响已建立的上游连接。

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

同源托管是关键：Cookie（`admin_session`、`admin_bind`）、CSRF 校验、扫码页的 CSP `frame-src` 全部复用原服务，无需任何跨域代理。配置与状态写入 Electron `userData` 目录，安装包本身保持只读。

## 快速开始

```bash
cd llm-platform-desktop
npm install
npm run dev
```

首次启动会先构建界面，再打开桌面窗口并拉起服务。首次进入控制台需要**初始化管理员账号与密码**（保存在本机状态文件中，密码以 scrypt 加盐哈希存储）；登录后进入「上游连接」页，点击发起扫码，用企业微信扫码并在手机端确认，状态变为「上游已连接」后即可创建租户 Key。

生产构建与打包：

```bash
npm run build          # tsc + vite build，产物在 dist-electron/ 与 service/public/
npm run dist:mac       # macOS dmg（x64 + arm64）
npm run dist:win       # Windows nsis（x64）
npm run dist           # 双平台
```

> 打包需要本机有足够磁盘空间（Electron 二进制与 electron-builder 缓存约数百 MB）。macOS 打 Windows 包可能需要 Wine；CI 中建议分平台执行。

## 持续集成与发布

主仓库在 Gitee，[GitHub 仓库](https://github.com/jiashaoying/llm-platform-desktop) 为其镜像；Gitee 的「仓库镜像管理」会把分支与标签同步到 GitHub，由 GitHub Actions 执行流水线。

- 推送到 `main` 或发起 PR：`.github/workflows/ci.yml` 安装依赖、构建（tsc + vite）并运行 `npm run verify`，随后在 macOS / Windows 上打包，产物以 Actions artifacts 保留 14 天，不创建 Release。
- 推送 `v*` 标签：`.github/workflows/release.yml` 以标签号作为版本号打包 macOS（x64 + arm64 dmg）与 Windows（x64 nsis），并创建同名 GitHub Release。

发版只需打标签并推送：

```bash
git tag v0.2.0
git push origin v0.2.0
```

镜像同步有约 5 分钟延迟。产物未做代码签名：macOS 首次打开需右键「打开」，或执行 `xattr -dr com.apple.quarantine "/Applications/LLM Platform Desktop.app"`；Windows 会出现 SmartScreen 提示，选择「更多信息 → 仍要运行」。

依赖版本由 `package-lock.json` 锁定，CI 使用 `npm ci --ignore-scripts` 安装并缓存 npm 依赖（跳过 electron 的二进制下载与 macOS 专有的开发期重签名脚本，打包时由 electron-builder 自行获取 Electron）。

## 使用

- **管理后台登录**：账号 + 密码登录控制台，支持首次初始化与修改密码；与企业微信扫码互不影响。忘记密码见 [docs/admin-password-reset.md](docs/admin-password-reset.md)。
- **服务概览**：查看上游状态、令牌到期时间、运行时长、局域网地址；可手动续期。
- **上游连接**：企业微信扫码页始终在新窗口打开；二维码倒计时与授权状态实时更新；已连接时可一键断开，清除本地令牌并停止自动续期。
- **租户密钥**：创建、改名、启停、轮换、删除独立 `sk-lap-…` Key，列表默认打码。
- **模型与日志**：上游模型列表与增量请求日志（3 秒刷新，窗口失焦暂停）。
- **设置**：上游地址、监听地址与端口、界面主题、管理密码；保存后重启服务生效。

客户端接入与原项目一致：

```bash
export ANTHROPIC_BASE_URL=http://<host>:9100
export ANTHROPIC_AUTH_TOKEN=sk-lap-...
```

OpenAI 兼容端点为 `/v1/chat/completions`，Anthropic 兼容端点为 `/v1/messages`。

## 配置

首次启动的设置来自 `settings.json`（位于系统用户数据目录，可用「设置 → 数据与存储」查看路径），未配置时回退到环境变量 / `.env.example` 中的值。

后端全部环境变量（`UPSTREAM_BASE_URL`、`HOST`、`PORT`、`DATA_DIR` 等）保持与原 `llm-api-platform` 一致；桌面端通过子进程环境变量注入，不修改安装包内文件。

## 验证

```bash
npm run verify
```

脚本会拉起离线 mock 上游（19100）与中转服务（19101），依次验证：桌面 UI 同源提供、管理后台账号密码登录（初始化 / 错误密码 / 修改密码）、企业微信扫码只连接上游且不签发管理会话、上游状态与模型、租户 CRUD、租户 Key 调用兼容接口。无需真实企业微信账号。

## 安全

- 渲染进程 `contextIsolation: true`、`nodeIntegration: false`，preload 仅暴露必要的 IPC。
- 窗口导航与外链窗口均受白名单限制：仅允许本地服务、上游 origin 与 `open.work.weixin.qq.com`。
- 上游令牌不出现在任何管理接口响应中；租户 Key 仅在用户主动点击时显示或复制。
- 管理密码以 scrypt（随机盐）哈希落盘，登录失败按 IP 限频；修改密码会使其他设备的管理会话立即失效。
- 管理会话与企业微信扫码完全解耦：扫码不再签发 `admin_session`，扫码接口本身也要求先登录管理后台。
- 状态文件以 0700 目录 / 0600 文件权限写入用户数据目录；日志不记录完整 Key。
- 默认明文 HTTP 监听，仅建议在可信局域网使用；公网请置于 HTTPS 反向代理之后。

## 目录

```
electron/   主进程、preload、服务子进程管理、路径与设置
ui/         React + TypeScript + Vite 界面
service/    原样 vendored 的 llm-api-platform（仅替换 public/ 构建产物）
scripts/    mock 上游端到端验证
docs/       使用帮助文档（如《忘记管理员密码》）
```

`service/` 中的后端业务代码与原项目完全一致，所有 `/api/admin/*` 与 `/v1/*` 契约保持不变。

## 许可证

[MIT](./LICENSE) © 2026 贾少英
