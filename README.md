# sweetdesk

自建远程桌面。借鉴 [MeshCentral](https://github.com/Ylianst/MeshCentral) 的连接模型（Agent 出站、服务端中继、浏览器观看），协议和实现是自己的。

当前已经能：浏览器登录、从网站下载 Windows Agent、看真实桌面、键鼠、剪贴板文本、设备级「连接前需确认」、无人登录时看/控登录界面。范围和后期方向见 `todolist.md`。

## 技术栈

- Agent：Rust（Windows DXGI，失败则 GDI）
- 服务端：pnpm + Hono
- Web：Vite + React + TypeScript + Ant Design

## 架构

三个进程，浏览器和 Agent 都**主动连**服务端（Agent 出站，不需要入站端口）。通道分两层：**控制面**（登记、开会话、设备推送）和**数据面**（画面 / 键鼠 / 剪贴板），数据面在服务端是**不透明 pipe**，不解包、不转码，方便以后换 WebRTC P2P。

```mermaid
flowchart LR
    subgraph Web["浏览器 Viewer（apps/web · React + AntD）"]
        Viewer["登录 / 设备列表 / Canvas 查看器"]
    end

    subgraph Server["服务端（apps/server · Hono + ws）"]
        Http["HTTP API"]
        Static["静态托管 dist"]
        WsUser["WS /user（控制面）"]
        WsAgent["WS /agent（控制面）"]
        Relay["WS /relay/:id（数据面 pipe）"]
    end

    subgraph Agent["Agent（crates/agent · Rust）"]
        Ctrl["控制面 client"]
        Data["数据面 client"]
        Svc["SYSTEM 服务（session 0）"]
        Helper["会话 helper（用户会话）"]
        Cap["DXGI/GDI 采集 · 注入 · 剪贴板"]
    end

    Viewer -->|"HTTP /api"| Http
    Viewer -->|"控制面"| WsUser
    Viewer -->|"数据面 role=browser"| Relay

    Ctrl -->|"出站 · 控制面"| WsAgent
    Data -->|"出站 · 数据面 role=agent"| Relay

    Http -.->|"session.open 下发"| WsAgent
    WsAgent -->|"收 session.open"| Ctrl

    Svc -->|"spawn helper"| Helper
    Helper --> Cap
    Data --> Cap
```

## 开发时跑起来

三个终端，在仓库根目录：

```bash
pnpm install
pnpm dev
```

```bash
cargo run -p sweetdesk-agent -- --server ws://127.0.0.1:8787 --token dev-enroll
```

浏览器打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)（不要走系统 HTTP 代理；本机 Clash 之类需要绕过 `127.0.0.1`）。

- 账号 `admin`
- 密码 `sweetdesk`

设备上线后点「连接」。鼠标键盘会注入到被控机；查看器里粘贴走剪贴板文本。

本机看本机会「套娃」（采集把浏览器自己也抓进去），这是整屏采集的正常现象。用另一台设备打开页面再连就不会。

## 下载 / 安装 Agent

登录网页后，设备页右上角 **Download Windows Agent**（中文：下载 Windows Agent）。下到的 `sweetdesk-agent.exe` 已写入服务器地址和登记令牌。

发布前在仓库编一次安装包本体：

```bash
cargo build -p sweetdesk-agent --release
```

服务端会优先用 `target/release/sweetdesk-agent.exe`，没有再用 debug。公网把 `SWEETDESK_AGENT_URL` 设成 `wss://你的域名`，下载的 exe 就会连公网。

双击 exe：

- **Yes**：安装为 Windows 服务（需管理员，开机自启）。远程桌面时在当前登录用户里拉助手采屏。
- **No**：只在当前用户会话里立刻运行。
- **Cancel**：退出。

命令行：

```text
sweetdesk-agent.exe --install
sweetdesk-agent.exe --uninstall
```

`--uninstall` 只删 Windows 服务。要电脑上不留痕迹，用下面的干净卸载。

命令行带了 `--server` / `--token`（例如 `cargo run -- --server ...`）不会弹安装对话框。

## 干净卸载

右键以管理员运行：

```text
scripts/uninstall-agent.bat
```

没有管理员权限时会再弹一次 UAC。真正干活的是同目录的 `uninstall-agent.ps1`。

会清掉：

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
| 登记令牌 | `dev-enroll` |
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
SWEETDESK_ADMIN_PASSWORD=<强口令> \
SWEETDESK_ENROLL_TOKEN=<登记令牌> \
SWEETDESK_PUBLIC_URL=https://你的域名 \
SWEETDESK_DATA_DIR=/var/lib/sweetdesk \
  pnpm --filter @sweetdesk/server start
```

要直接上 HTTPS / WSS，给 `SWEETDESK_TLS_CERT` / `SWEETDESK_TLS_KEY` 指到证书和私钥路径（同端口）。不设就走 HTTP，前面挂 Nginx / Caddy / Cloudflare 反代即可，反代记得把 `/agent`、`/user`、`/relay/*` 的 WebSocket 升级透传。

设备注册表（离线设备也可见、可配同意开关）落盘在 `SWEETDESK_DATA_DIR/devices.json`。

### 生产必需变量

`SWEETDESK_ENV=production` 时，以下三项只要还是开发默认值（或缺失）就会拒绝启动：

- `SWEETDESK_JWT_SECRET`
- `SWEETDESK_ADMIN_PASSWORD`
- `SWEETDESK_ENROLL_TOKEN`

其余可选：`SWEETDESK_PORT`、`SWEETDESK_TENANT`、`SWEETDESK_CONSENT_TIMEOUT`（秒，默认 30）、`SWEETDESK_WEB_ORIGIN`（逗号分隔的 CORS 白名单）、`SWEETDESK_WEB_DIST`（默认 `apps/web/dist`）、`SWEETDESK_AGENT_EXE`、`SWEETDESK_AGENT_URL`。

## 仓库

```
apps/server              Hono 控制面 + WebSocket 中继 + Agent 下载
apps/web                 登录 / 设备列表 / canvas 查看器
packages/protocol        控制 JSON + 二进制帧（源码即约定）
crates/agent             Rust Agent
scripts/smoke.mjs        协议冒烟
scripts/uninstall-agent.bat   干净卸载（双击，会提权）
scripts/uninstall-agent.ps1   卸载实际逻辑
todolist.md              已拍板范围和后期接缝
```
