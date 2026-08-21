import { theme, type ThemeConfig } from 'antd'

export const antdTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#e0a04a',
    colorInfo: '#e0a04a',
    colorSuccess: '#8fbf9a',
    colorError: '#d46a6a',
    colorBgBase: '#1b1511',
    colorBgContainer: '#241c16',
    colorTextBase: '#f3ead9',
    colorBorder: 'rgba(243, 234, 217, 0.12)',
    borderRadius: 10,
    fontFamily: "'IBM Plex Sans', 'Segoe UI', sans-serif",
    fontSize: 14,
  },
  components: {
    Button: {
      controlHeight: 40,
      fontWeight: 500,
    },
    Input: {
      controlHeight: 40,
    },
  },
}
