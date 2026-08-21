import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ConfigProvider } from 'antd'
import { App } from './App.tsx'
import { LocaleProvider, useI18n } from './i18n/LocaleProvider.tsx'
import { antdTheme } from './theme.ts'
import './styles.css'

function ThemedApp() {
  const { antdLocale } = useI18n()
  return (
    <ConfigProvider theme={antdTheme} locale={antdLocale}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ConfigProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <ThemedApp />
  </LocaleProvider>,
)
