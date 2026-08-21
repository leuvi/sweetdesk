export const LOCALES = ['en', 'zh'] as const
export type Locale = (typeof LOCALES)[number]

export const en = {
  loginKicker: 'self-hosted remote',
  loginSubtitle: 'Sit down at another computer. Built to grow later without starting over.',
  username: 'Username',
  password: 'Password',
  openConsole: 'Open console',
  defaultHint: 'Default admin / sweetdesk',
  required: 'Required',
  signOut: 'Sign out',
  devicesKicker: 'devices',
  devicesTitle: 'Online devices',
  emptyAgent: 'No devices online yet. Download the Windows Agent installer and run it on the computer you want to control.',
  consentRequired: 'Ask before connecting',
  downloadAgent: 'Download Windows Agent',
  downloading: 'Preparing download…',
  connect: 'Connect',
  back: 'Back',
  status: 'Status',
  display: 'Display',
  fps: 'FPS',
  opening: 'Opening session…',
  connected: 'Connected',
  closed: 'Disconnected {reason}',
  langEn: 'EN',
  langZh: '中文',
  language: 'Language',
  error_invalid_credentials: 'Invalid username or password',
  error_invalid_json: 'Invalid request',
  error_unauthorized: 'Please sign in again',
  error_device_offline: 'Device is offline',
  error_session_declined: 'The other side declined the connection',
  error_session_timeout: 'Nobody accepted the connection in time',
  error_unknown: 'Something went wrong',
  error_agent_binary_missing: 'Agent binary is not on the server yet. Build it with cargo build -p sweetdesk-agent --release',
} as const

export type MessageKey = keyof typeof en

export const zh: Record<MessageKey, string> = {
  loginKicker: '自建远程',
  loginSubtitle: '坐到另一台电脑前。先自用，架构按以后会扩展来设计。',
  username: '账号',
  password: '密码',
  openConsole: '打开控制台',
  defaultHint: '默认 admin / sweetdesk',
  required: '必填',
  signOut: '退出',
  devicesKicker: 'devices',
  devicesTitle: '在线的设备',
  emptyAgent: '还没有在线的设备。下载 Windows Agent 安装包，在需要被控的电脑上运行。',
  consentRequired: '连接前需确认',
  downloadAgent: '下载 Windows Agent',
  downloading: '正在准备下载…',
  connect: '连接',
  back: '返回',
  status: '状态',
  display: '画面',
  fps: 'FPS',
  opening: '正在建立会话…',
  connected: '已连接',
  closed: '已断开 {reason}',
  langEn: 'EN',
  langZh: '中文',
  language: '语言',
  error_invalid_credentials: '账号或密码不对',
  error_invalid_json: '请求无效',
  error_unauthorized: '请重新登录',
  error_device_offline: '设备不在线',
  error_session_declined: '对方拒绝了连接请求',
  error_session_timeout: '确认超时，连接已取消',
  error_unknown: '出了点问题',
  error_agent_binary_missing: '服务器上还没有 Agent 程序。先在仓库执行 cargo build -p sweetdesk-agent --release',
}

export const catalogs: Record<Locale, Record<MessageKey, string>> = { en, zh }

export const localeHtml: Record<Locale, string> = {
  en: 'en',
  zh: 'zh-CN',
}

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'zh'
}

export function errorKey(code: string | undefined): MessageKey {
  const key = `error_${(code ?? 'unknown').replace(/[\s-]/g, '_')}` as MessageKey
  return key in en ? key : 'error_unknown'
}
