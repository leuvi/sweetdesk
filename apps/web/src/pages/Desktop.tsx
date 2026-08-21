import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Button } from 'antd'
import type { Perms } from '@sweetdesk/protocol'
import { FULL_PERMS } from '@sweetdesk/protocol'
import { openSession } from '../api.ts'
import { Viewer } from '../desktop/Viewer.tsx'
import { wsUrl } from '../desktop/transport.ts'
import { createWsTransport } from '../desktop/wsTransport.ts'
import type { DesktopTransport } from '../desktop/transport.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { useI18n } from '../i18n/LocaleProvider.tsx'
import { errorKey, type MessageKey } from '../i18n/messages.ts'

type Status = { kind: 'opening' } | { kind: 'connected' } | { kind: 'closed'; reason: string }

const REASON_KEYS: Record<string, MessageKey> = {
  declined: 'error_session_declined',
  timeout: 'error_session_timeout',
  'agent-offline': 'error_device_offline',
}

export function DesktopPage() {
  const { deviceId } = useParams()
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'opening' })
  const [transport, setTransport] = useState<DesktopTransport | null>(null)
  const [perms, setPerms] = useState<Perms>(FULL_PERMS)
  const [stats, setStats] = useState({ fps: 0, size: '—' })
  const statsRef = useRef(setStats)
  statsRef.current = setStats

  useEffect(() => {
    if (!deviceId) return
    let alive = true
    let tport: DesktopTransport | null = null
    setStatus({ kind: 'opening' })
    setError(null)
    void (async () => {
      try {
        const session = await openSession(deviceId)
        if (!alive) return
        setPerms(session.perms)
        const url = wsUrl(`${session.relay_path}&role=browser&token=${encodeURIComponent(session.token)}`)
        tport = createWsTransport(url)
        tport.onReady(() => setStatus({ kind: 'connected' }))
        tport.onClose((reason) => setStatus({ kind: 'closed', reason }))
        setTransport(tport)
      } catch (err) {
        if (alive) {
          const code = err instanceof Error ? err.message : 'unknown'
          setError(code)
        }
      }
    })()
    return () => {
      alive = false
      tport?.close()
    }
  }, [deviceId])

  const statusText = error
    ? t(errorKey(error))
    : status.kind === 'closed'
      ? (REASON_KEYS[status.reason] ? t(REASON_KEYS[status.reason]) : t('closed', { reason: status.reason }).trim())
      : t(status.kind)

  return (
    <div className="desktop-shell">
      <div className="desktop-hud">
        <Link to="/">
          <Button size="small">{t('back')}</Button>
        </Link>
        <span className="wordmark" style={{ fontSize: 18 }}>
          <em>sweet</em>desk
        </span>
        <span className="hud-stat">
          {t('status')} <strong>{statusText}</strong>
        </span>
        <span className="hud-stat">
          {t('display')} <strong>{stats.size}</strong>
        </span>
        <span className="hud-stat">
          {t('fps')} <strong>{stats.fps}</strong>
        </span>
        <span className="hud-stat mono">{deviceId}</span>
        <span className="hud-lang">
          <LanguageSwitch />
        </span>
      </div>
      {transport && !error ? (
        <Viewer transport={transport} perms={perms} onStats={(s) => statsRef.current(s)} />
      ) : (
        <div className="desktop-stage" />
      )}
    </div>
  )
}
