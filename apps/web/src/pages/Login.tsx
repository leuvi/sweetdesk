import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Form, Input } from 'antd'
import { login } from '../api.ts'
import { saveAuth } from '../auth.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { useI18n } from '../i18n/LocaleProvider.tsx'
import { errorKey } from '../i18n/messages.ts'

export function LoginPage() {
  const nav = useNavigate()
  const { t, locale } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  return (
    <div className="login-shell">
      <div className="login-lang">
        <LanguageSwitch />
      </div>
      <div className="login-card">
        <div className="login-kicker">{t('loginKicker')}</div>
        <h1 className="wordmark login-title">
          <em>sweet</em>desk
        </h1>
        <p className="login-sub">{t('loginSubtitle')}</p>
        <Form
          key={locale}
          layout="vertical"
          initialValues={{ username: 'admin', password: 'sweetdesk' }}
          onFinish={async (values: { username: string; password: string }) => {
            setPending(true)
            setError(null)
            try {
              const res = await login(values.username, values.password)
              saveAuth(res)
              nav('/')
            } catch (err) {
              setError(err instanceof Error ? err.message : 'unknown')
            } finally {
              setPending(false)
            }
          }}
        >
          <Form.Item name="username" label={t('username')} rules={[{ required: true, message: t('required') }]}>
            <Input autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label={t('password')} rules={[{ required: true, message: t('required') }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={pending}>
            {t('openConsole')}
          </Button>
        </Form>
        {error ? <div className="hint">{t(errorKey(error))}</div> : <div className="hint">{t('defaultHint')}</div>}
      </div>
    </div>
  )
}
