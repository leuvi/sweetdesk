# sweetdesk

自建远程桌面。轻量的 [Rust](https://www.rust-lang.org/) Agent 把 Windows 桌面通过 [Hono](https://hono.dev/) 中继服务器推到浏览器——不依赖第三方服务、无需账号，整条链路都是你自己的。

[![Agent: Rust](https://img.shields.io/badge/Agent-Rust-orange)](https://www.rust-lang.org/)
[![Server & Web: TypeScript](https://img.shields.io/badge/Server%20%26%20Web-TypeScript-blue)](https://www.typescriptlang.org/)
[![Web: React + Ant Design](https://img.shields.io/badge/Web-React%20%2B%20AntD-61dafb)](https://react.dev/)
[![WebSocket relay](https://img.shields.io/badge/transport-WebSocket-lightgrey)](#)

[English](./README.md)

---

## 它是干嘛的

从浏览器登录、下载 Windows Agent，然后实时远程操控一台电脑。

- **浏览器查看器** —— 登录、设备列表、Canvas 实时画面流。
- **Windows Agent**（Rust）—— DXGI 桌面采集（失败回退 GDI），脏矩形 JPEG 编码。
- **完整操控** —— 键鼠注入（`SendInput`）+ 剪贴板文本同步。
- **登录桌面支持** —— 作为 Windows 服务（SYSTEM）运行，在用户会话里拉 helper 采屏；无人登录时用 winlogon 令牌回退。
- **设备级同意开关** —— 「连接前需确认」，支持同意 / 拒绝 / 超时。
- **自托管、默认安全** —— 生产模式若仍在使用默认口令或密钥会拒绝启动。

## 架构

三个逻辑组件。浏览器和 Agent 都**主动连接**服务端（Agent 不需要入站端口）。通道分两层：**控制面**（登记、会话、设备推送）和**数据面**（画面 / 键鼠 / 剪贴板）。服务端完成 relay 会话鉴权后，只转发数据面消息，不解析或转码二进制帧。交互模式下，Agent 在当前进程内运行会话 worker；服务模式下，SYSTEM 控制进程会在活动用户桌面或登录桌面启动 helper 来运行这个 worker。

```mermaid
flowchart LR
    subgraph Web["浏览器（apps/web · React + AntD）"]
        Viewer["登录 / 设备列表 / Canvas 查看器"]
    end

    subgraph Server["服务端（apps/server · Hono + ws）"]
        Http["HTTP API"]
        Static["静态 Web 资源"]
        WsUser["WS /user · 设备控制"]
        WsAgent["WS /agent · Agent 控制"]
        Relay["WS /relay/:id · 透明数据转发"]
    end

    subgraph Agent["Windows Agent（crates/agent · Rust）"]
        Ctrl["控制 client<br/>交互进程或 SYSTEM 服务"]
        Session["会话 worker<br/>relay + 采集 + 输入 + 剪贴板"]
    end

    Static -->|"生产环境 HTML / JS / CSS"| Viewer
    Viewer -->|"HTTP /api"| Http
    Viewer <-->|"设备推送 / 心跳"| WsUser
    Ctrl <-->|"出站控制 WS<br/>登记 / session.open / 心跳"| WsAgent
    Http -.->|"创建会话 / sendAgent"| WsAgent
    Ctrl -->|"交互：进程内运行<br/>服务：启动 helper"| Session
    Viewer <-->|"role=browser<br/>画面 / 输入 / 剪贴板"| Relay
    Session <-->|"出站 WS role=agent<br/>画面 / 输入 / 剪贴板"| Relay
```

## 技术栈

| 部分 | 技术 |
|------|------|
| Agent | Rust（Windows DXGI，失败回退 GDI） |
| 服务端 | pnpm + Hono + ws |
| Web | Vite + React + TypeScript + Ant Design |

## 开发时跑起来

三个终端，在仓库根目录：

```bash
# 终端 1 & 2 —— 服务端 + Web
pnpm install
pnpm dev
```

```bash
# 终端 3 —— 本地 Agent 推测试图案
cargo run -p sweetdesk-agent -- --server ws://127.0.0.1:8787 --token dev-enroll
```

浏览器打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)（不要走系统 HTTP 代理；本机 Clash 之类需要绕过 `127.0.0.1`）。

- 账号 `admin`
- 密码 `sweetdesk`

设备上线后点「连接」。鼠标键盘会注入到被控机；查看器里粘贴走剪贴板文本。

本机看本机会「套娃」（采集把浏览器自己也抓进去），这是整屏采集的正常现象。用另一台设备打开页面再连就不会。

## 下载 / 安装 Agent

登录网页后，设备页右上角 **Download Windows Agent**（中文：下载 Windows Agent）。下到的 `sweetdesk-agent.exe` 已写入服务器地址和一次性登记票据。票据默认 30 分钟有效（可用 `SWEETDESK_ENROLL_TICKET_TTL` 调整）；过期后重新下载即可。

发布前在仓库编一次安装包本体：

```bash
cargo build -p sweetdesk-agent --release
```

服务端会优先用 `target/release/sweetdesk-agent.exe`，没有再用 debug。公网把 `SWEETDESK_PUBLIC_URL` 设成 `https://你的域名`，下载的 exe 就会自动走 WSS 连公网。

双击 exe：

- **Yes**：安装为 Windows 服务（需管理员，开机自启）。远程桌面时在当前登录用户里拉助手采屏。
- **No**：只在当前用户会话里立刻运行。
- **Cancel**：退出。

命令行：

```text
sweetdesk-agent.exe --install
sweetdesk-agent.exe --uninstall
```

`--uninstall` 只删 Windows 服务。要电脑上不留痕迹，用下面的干净卸载。命令行带了 `--server` / `--token` 不会弹安装对话框。

## 干净卸载

右键以管理员运行：

```text
scripts/uninstall-agent.bat
```

没有管理员权限时会再弹一次 UAC。真正干活的是同目录的 `uninstall-agent.ps1`。会清掉：

| 类型 | 内容 |
|------|------|
| 进程 | `sweetdesk-agent.exe` |
| 服务 | `SweetDeskAgent`（先停再删） |
| 安装目录 | `C:\Program Files\SweetDesk`，以及 ProgramData / AppData 下的 SweetDesk |
| 用户目录 | 各用户桌面、下载、文档里的 `sweetdesk-agent.exe` / `.json` / `.log` |
| 注册表 | `HKLM\SYSTEM\...\Services\SweetDeskAgent`、事件日志源、`SOFTWARE\SweetDesk`、Run 启动项 |
| 其它 | 名称含 SweetDesk 的计划任务、防火墙规则、Prefetch |

不会删除本仓库源码，也不会全盘扫描。若服务注册表键仍被系统占用，重启一次即可。

## 默认配置

见 `.env.example`。开发默认：

| 项 | 值 |
|----|----|
| Web | `http://127.0.0.1:5173` |
| Server | `http://127.0.0.1:8787` |
| Agent 连接 | `ws://127.0.0.1:8787` |
| 开发登记令牌 | `dev-enroll` |
| 租户 | `default` |

调试链路可给 Agent 加 `--fake`，推测试图案而不是真桌面。

## 公网部署（单进程）

生产模式下服务端会直接托管打包好的前端，HTTP 和 WebSocket 同端口，一个进程跑完：

```bash
# 1. 打包前端（产出 apps/web/dist）
pnpm --filter @sweetdesk/web build

# 2. 编译 Agent 本体（供网站下载）
cargo build -p sweetdesk-agent --release

# 3. 用生产配置启动（缺默认口令会拒绝启动）
SWEETDESK_ENV=production \
SWEETDESK_JWT_SECRET=<随机长字符串> \
SWEETDESK_RELAY_SECRET=<另一个随机长字符串> \
SWEETDESK_ADMIN_PASSWORD=<强口令> \
SWEETDESK_PUBLIC_URL=https://你的域名 \
SWEETDESK_DATA_DIR=/var/lib/sweetdesk \
  pnpm --filter @sweetdesk/server start
```

要直接上 HTTPS / WSS，给 `SWEETDESK_TLS_CERT` / `SWEETDESK_TLS_KEY` 指到证书和私钥路径（同端口）。不设就走 HTTP，前面挂 Nginx / Caddy / Cloudflare 反代即可，反代记得把 `/agent`、`/user`、`/relay/*` 的 WebSocket 升级透传。

设备注册表（离线设备也可见、可配同意开关）落盘在 `SWEETDESK_DATA_DIR/devices.json`。

### 生产必需变量

`SWEETDESK_ENV=production` 时，以下三项只要还是开发默认值（或缺失）就会拒绝启动：

- `SWEETDESK_JWT_SECRET`
- `SWEETDESK_RELAY_SECRET`
- `SWEETDESK_ADMIN_PASSWORD`

其余可选：`SWEETDESK_PORT`、`SWEETDESK_TENANT`、`SWEETDESK_CONSENT_TIMEOUT`（秒，默认 30）、`SWEETDESK_ENROLL_TICKET_TTL`（秒，默认 1800）、`SWEETDESK_WEB_ORIGIN`（逗号分隔的 CORS 白名单）、`SWEETDESK_WEB_DIST`（默认 `apps/web/dist`）、`SWEETDESK_AGENT_EXE`、`SWEETDESK_AGENT_URL`。

只有服务端位于可信反向代理之后，且代理会删除或覆盖客户端传入的 `X-Real-IP` 和 `X-Forwarded-For` 请求头时，才设置 `SWEETDESK_TRUST_PROXY=true`。否则登录限流始终使用直连 socket 地址。

### 升级旧版 Agent

引入设备独立凭证之前构建的 Agent 不会保存设备密钥。仅在迁移期间设置 `SWEETDESK_ALLOW_LEGACY_ENROLL=true`，并将 `SWEETDESK_ENROLL_TOKEN` 设为原来的非默认令牌。旧令牌只能让已有且尚未确认凭证的设备重连，不能登记新设备。逐台替换为网页新下载的 Agent 后，关闭兼容开关并删除旧令牌。

## 仓库结构

```
apps/server              Hono 控制面 + WebSocket 中继 + Agent 下载
apps/web                 登录 / 设备列表 / canvas 查看器
packages/protocol        控制 JSON + 二进制帧（源码即约定）
crates/agent             Rust Agent
scripts/smoke.mjs        协议冒烟
scripts/uninstall-agent.bat   干净卸载（双击，会提权）
scripts/uninstall-agent.ps1   卸载实际逻辑
```

## License

MIT（见 `Cargo.toml`）。公开发布前会补上 `LICENSE` 文件。
