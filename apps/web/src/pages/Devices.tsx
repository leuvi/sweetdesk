import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Switch, Tooltip } from 'antd'
import type { DeviceInfo } from '@sweetdesk/protocol'
import { downloadWindowsAgent, fetchDevices, updateDevice } from '../api.ts'
import { clearAuth, loadAuth } from '../auth.ts'
import { wsUrl } from '../desktop/transport.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { useI18n } from '../i18n/LocaleProvider.tsx'
import { errorKey } from '../i18n/messages.ts'

export function DevicesPage() {
  const nav = useNavigate()
  const { t } = useI18n()
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const auth = loadAuth()

  function onConsentChange(device: DeviceInfo, checked: boolean) {
    setDevices((prev) => prev.map((d) => (d.id === device.id ? { ...d, requireConsent: checked } : d)))
    void updateDevice(device.id, { requireConsent: checked }).catch(() => {
      setDevices((prev) => prev.map((d) => (d.id === device.id ? { ...d, requireConsent: !checked } : d)))
    })
  }

  async function onDownload() {
    setDownloading(true)
    setDownloadError(null)
    try {
      await downloadWindowsAgent()
    } catch (err) {
      const code = err instanceof Error ? err.message : 'unknown'
      setDownloadError(t(errorKey(code)))
    } finally {
      setDownloading(false)
    }
  }

  useEffect(() => {
    void fetchDevices()
      .then((res) => setDevices(res.devices))
      .catch(() => setDevices([]))

    const token = auth?.token
    if (!token) return
    const ws = new WebSocket(wsUrl(`/user?token=${encodeURIComponent(token)}`))
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return
      try {
        const msg = JSON.parse(ev.data) as { t?: string; devices?: DeviceInfo[]; device?: DeviceInfo }
        if (msg.t === 'devices' && msg.devices) setDevices(msg.devices)
        if (msg.t === 'device.updated' && msg.device) {
          setDevices((prev) => {
            const next = prev.filter((d) => d.id !== msg.device!.id)
            if (msg.device!.online) next.push(msg.device!)
            return next.sort((a, b) => a.name.localeCompare(b.name))
          })
        }
      } catch {
        /* ignore */
      }
    })
    const beat = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ v: 1, t: 'heartbeat' }))
    }, 15000)
    return () => {
      window.clearInterval(beat)
      ws.close()
    }
  }, [auth?.token])

  return (
    <div className="devices-shell">
      <header className="topbar">
        <h1 className="wordmark">
          <em>sweet</em>desk
        </h1>
        <div className="topbar-actions">
          <Button type="primary" loading={downloading} onClick={() => void onDownload()}>
            {downloading ? t('downloading') : t('downloadAgent')}
          </Button>
          <LanguageSwitch />
          <span className="mono hud-stat">{auth?.user.name}</span>
          <Button
            onClick={() => {
              clearAuth()
              nav('/login')
            }}
          >
            {t('signOut')}
          </Button>
        </div>
      </header>
      <main className="devices-main">
        <p className="login-kicker">{t('devicesKicker')}</p>
        <h2 style={{ fontFamily: 'var(--font-serif)', fontWeight: 500, margin: '8px 0 24px' }}>{t('devicesTitle')}</h2>
        {downloadError ? <p className="hint">{downloadError}</p> : null}
        {devices.length === 0 ? (
          <div className="empty-state">{t('emptyAgent')}</div>
        ) : (
          devices.map((d) => (
            <div className="device-row" key={d.id}>
              <span className={d.online ? 'pulse on' : 'pulse'} />
              <div className="device-meta">
                <div className="device-name">{d.name}</div>
                <div className="device-id mono">
                  {d.os} · {d.id}
                </div>
              </div>
              <Tooltip title={t('consentRequired')}>
                <label className="consent-toggle">
                  <span className="consent-label">{t('consentRequired')}</span>
                  <Switch
                    size="small"
                    checked={d.requireConsent}
                    onChange={(checked) => onConsentChange(d, checked)}
                  />
                </label>
              </Tooltip>
              <Button
                type="primary"
                disabled={!d.online}
                href={`/desktop/${d.id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('connect')}
              </Button>
            </div>
          ))
        )}
      </main>
    </div>
  )
}
