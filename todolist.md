# SweetDesk 方向清单

根据评估阶段的选择整理。已拍板的打 `[x]`，未选的留 `[ ]`，作为后续迭代方向，不要当第一期范围。

原则：借鉴 MeshCentral 的连接模型（Agent 出站、服务端中继、浏览器观看），自己定协议，不 fork、不兼容 MeshAgent。

策略：**第一期求快、先自用能看到画面；后期功能用加法接上，不推倒重来。** 未勾选项（文件传输、macOS、WebRTC、多租户等）都按「加模块 / 加平台实现」来长，不改会话模型和身份模型。

---

## 1. 和 MeshCentral 的关系

- [x] **只借鉴架构，自己定协议**
  - 不 fork、不兼容 MeshAgent。
  - 拿走「Agent 出站 WSS + 服务端中继 + 浏览器观看」。
  - 用 Rust Agent + Hono 重写。丢掉 AMT / RDP / meshcore / Duktape。
- [ ] 协议兼容现有 MeshAgent
  - 新服务端接现成 MeshAgent，或 Rust Agent 连现成 MeshCentral。
  - 要复刻二进制握手 + meshcore JS 运行时。
- [ ] Fork MeshCentral 再换堆
  - 剪掉 AMT / RDP，Web 改 React，Agent 改 Rust。
  - MeshCentral 是 Express + 老 JS views + 满地 AMT，比重写更痛。

---

## 2. Agent 目标系统

采集和键鼠都是系统 API，多一个平台就多一条完整堆栈。

- [x] **第一期只 Windows**
  - DXGI 采集 + 服务 / 会话隔离 + 登录桌面。
- [ ] Windows + Linux
  - 还要 X11 / Wayland（PipeWire）、登录管理器、无头环境。
  - MeshCentral 在 Wayland 上至今仍有黑屏问题。
- [ ] Windows + Linux + macOS
  - macOS 还要 ScreenCaptureKit、辅助功能许可、签名 / 公证。

---

## 3. 访问模式

直接决定 Agent 要不要装成 Windows 服务、能不能控登录界面。

- [ ] 仅无人值守（登录界面也能控）
- [ ] 仅有人值守（对方要点同意）
- [x] **两种都要，组 / 设备可配**
  - 已有：可装 SYSTEM 服务 + 用户会话助手采屏；也可只在当前会话里立刻运行。
  - 已有：设备级同意框开关（连接前需确认，拒绝/超时回退）。
  - 未做：UAC / Secure Desktop 下的注入；登录桌面采集已接（winlogon 回退），真实锁屏/未登录场景待实测。

---

## 4. 第一期功能范围（核心远程桌面）

- [ ] 只要画面 + 键鼠
- [x] **画面 + 键鼠 + 剪贴板**
  - 剪贴板目前做了 Unicode 文本；图片（PNG / DIB）还没做。
  - 文件剪贴板（CF_HDROP）不算第一期。
- [ ] 再加文件传输
  - 另一条隧道，可复用会话中继，不是桌面协议本身。
- [ ] 还要远程终端
  - 另一条隧道（PTY / cmd），建议第二期以后。

---

## 5. 画面传输

- [x] **先 JPEG 脏矩形，协议预留 H.264**
  - 跟 MeshCentral 一样走浏览器原生 JPEG，实现快，带宽高。
  - 协议把 `codec` 做成可升级字段，之后加硬件 H.264 + WebCodecs。
- [ ] 第一期就上 H.264 硬件编码
  - 体验更贴 AnyDesk / RustDesk。
  - Windows 要 Media Foundation / NVENC，浏览器用 WebCodecs 或 WebRTC。
- [ ] 第一期就 WebRTC P2P
  - 能绕过服务端中继，但要做 STUN / TURN 和穿透失败回退。
  - MeshCentral 也是先 WS 中继再尝试切 WebRTC。第一期不做。

---

## 6. 产品定位

- [x] **自建自用（单部署）**
  - 一个（或几个）本地账号 + 设备列表。
  - 认证做薄：安装令牌 / device key。HTTPS 公网包装还没做。
  - 目标形态：登录网站下载 Agent，可部署到已备案国内机或海外机（如德国 + Cloudflare）。
- [ ] 团队自建，多用户权限
  - 用户 / 角色、设备分组、谁能连哪台机。还不用多租户。
- [ ] 要做成可卖产品
  - 多租户、代码签名、杀软误报治理、许可协议要避开 RustDesk 的 AGPL。

---

## 落地顺序（第一期）

按当前已选项，建议顺序如下。未勾选的大项不要插进这条线。

1. [x] 协议 + 假 Agent：Hono 中继 + 浏览器 canvas 播 JPEG；Rust 进程推测试图、收键鼠日志
2. [x] 用户会话采集：DXGI + 脏矩形 JPEG + `SendInput`
3. [x] 剪贴板：文本（图片后续）
4. [x] 服务化：网站下载 Windows Agent（配置打进 exe）；`--install` 装服务；桌面会话在用户会话里拉助手
5. [x] 干净卸载：`scripts/uninstall-agent.bat`（提权后清服务、文件、注册表、下载残留）
6. [x] 同意框开关 + 登录桌面（Winlogon）
   - 设备级 `requireConsent` 落盘，设备列表可开关「连接前需确认」
   - 需确认时 Agent 弹框（服务模式经 `WTSSendMessage` 投到用户会话），拒绝/超时回 `session.reject`
   - 无人登录时服务回退用 winlogon 令牌在会话 1 拉 helper，可看/控登录界面
7. [x] 公网部署包装：HTTPS / WSS、前端打进 Hono、设备落盘、改掉开发默认口令
   - 生产模式（`SWEETDESK_ENV=production`）下默认口令/密钥直接拒启
   - `SWEETDESK_TLS_CERT/KEY` 起 HTTPS，前端 `apps/web/dist` 由 Hono 同源托管（SPA fallback）
   - 设备注册表 JSON 落盘（`SWEETDESK_DATA_DIR`），离线设备仍可见可配

---

## 明确不做（直到对应选项被勾上）

- 兼容 MeshAgent / 对接现成 MeshCentral
- Linux / macOS Agent
- 文件传输、远程终端
- 第一期 H.264、WebRTC P2P
- 多租户 UI、SSO、设备分组权限树、会话录像
- AMT / vPro / 浏览器 RDP

这些是「现在不实现」，不是「架构上不允许」。只要下面的接缝在，勾上之后是加代码，不是重写第一期。

---

## 架构预留（第一期必须留下的接缝）

第一期可以不做功能，但下面这些现在就要按「以后会有」来建。成本很低，省掉就会在后期变成迁移。

### 身份和权限（为多租户 / 多角色）

- 用户、设备、会话都带 `tenant_id`，第一期全部写 `"default"`。
- Agent 身份是 `device_id` + 密钥；安装令牌签发时就绑定租户。Agent 不需要知道租户。
- 中继 URL 用短 TTL、不透明的 session token，服务端校验，绑定 `device_id + user_id + tenant_id + perms + exp`。
- `session.open` 带权限位（键鼠、剪贴板进 / 出、只读）。第一期可以永远发「全权限」，但结构和 Agent 执行逻辑要在。
- 设备列表、在线推送按「当前用户能看到的集合」过滤，不要全局 `SELECT *`。

### 传输和编码（为 WebRTC / H.264）

- 桌面协议和传输分开。查看器吃「帧流」，不要把 JPEG 解码写死在 `ws.onmessage` 里。
- 控制面（上线、开会话、同意、权限）和数据面（画面 / 键鼠 / 剪贴板）分开。WebRTC 只替换数据面。
- 服务端数据面是不透明 pipe，不改包、不转码、不看帧内容。否则 P2P 绕不开服务端。
- 二进制帧头留 `codec`（`1` = JPEG，`2` 预留 H.264）。
- 控制消息可带 `transport`（`ws` | `webrtc`）。第一期只实现 `ws`，会话先中继、再升级。

### 通道模型（为文件传输 / 终端 / 以后任意能力）

- 一次远程会话里可以有多条逻辑通道（desktop / clipboard / file / terminal…），不要把「连上 = 只有画面」。
- 剪贴板已经是独立消息类型；文件传输、终端以后各开一条通道，复用同一套中继和鉴权。
- 新能力用能力声明（`caps`）协商，旧 Agent 不声明就不开启，保持向后兼容。

### 平台（为 macOS / Linux）

- Agent 里采集、输入、剪贴板、服务安装都走平台 trait / 模块，Windows 是第一个实现。
- 控制面协议、设备身份、中继、查看器与 OS 无关。加 macOS 是新采集 / 键鼠 / 权限实现，不是新协议。
- 进程模型（服务 + 会话助手）按 Windows 来，别的平台用自己的驻留方式，对外仍是同一个 Agent 协议。

### 第一期不要做、也不要提前空转的

- 多租户 UI、角色编辑器、STUN / TURN、SDP 状态机、macOS 采集、文件传输协议细节。

---

## 后期加功能时怎么长（不推倒）

| 要加的 | 怎么接 | 会不会动第一期 |
|--------|--------|----------------|
| 文件传输 | 新通道 + 中继复用，Agent 加读写文件 | 否，加模块 |
| 远程终端 | 新通道 + PTY | 否，加模块 |
| macOS / Linux Agent | 实现采集 / 输入 / 剪贴板 trait | 否，加平台；协议和服务端不动 |
| H.264 | 帧头 `codec=2`，Agent 硬件编码，浏览器 WebCodecs | 否，查看器按 codec 分支 |
| WebRTC | 数据面换 DataChannel；信令走控制面；失败回退 WS | 否，加传输实现 |
| 多角色 / 设备组 | 服务端 ACL 填权限位；Agent 已按位执行 | 否，改服务端鉴权 |
| 多租户 | 用已有 `tenant_id` 过滤；或加域名 / 路径 | 否，数据已隔离 |
| 可卖产品（签名、杀软） | 安装包 / 签名 / 文档，不改协议 | 否 |
