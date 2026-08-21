import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@sweetdesk/protocol': path.resolve(__dirname, '../../packages/protocol/src/index.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787' },
      '/user': { target: 'ws://127.0.0.1:8787', ws: true },
      '/relay': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
})
