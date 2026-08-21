import { useI18n } from './LocaleProvider.tsx'

export function LanguageSwitch() {
  const { locale, setLocale, t } = useI18n()
  return (
    <div className="lang-switch" role="group" aria-label={t('language')}>
      <button type="button" className={locale === 'en' ? 'on' : undefined} onClick={() => setLocale('en')}>
        {t('langEn')}
      </button>
      <button type="button" className={locale === 'zh' ? 'on' : undefined} onClick={() => setLocale('zh')}>
        {t('langZh')}
      </button>
    </div>
  )
}
