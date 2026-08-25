import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { config } from './config.ts'
import { app } from './http.ts'
import { attachWebSockets } from './sockets.ts'
import { cleanupSessions } from './store.ts'
import { loadRegistry } from './registry.ts'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
}

function serveStaticApp(dist: string): void {
  app.get('*', (c) => {
    const rel = decodeURIComponent(new URL(c.req.url).pathname)
    let file = path.join(dist, rel)
    if (!file.startsWith(dist)) file = path.join(dist, 'index.html')
    if (!existsSync(file) || !statSync(file).isFile()) file = path.join(dist, 'index.html')
    if (!existsSync(file)) return c.notFound()
    const headers: Record<string, string> = {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    }
    if (rel.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable'
    else headers['cache-control'] = 'no-cache'
    return c.body(readFileSync(file), 200, headers)
  })
}

async function main() {
  await loadRegistry()

  const listening = serve({
    fetch: app.fetch,
    port: config.port,
    hostname: '0.0.0.0',
    ...(config.tls
      ? {
          createServer: createHttpsServer,
          serverOptions: {
            cert: readFileSync(config.tls.cert),
            key: readFileSync(config.tls.key),
          },
        }
      : {}),
  })

  if (config.tls) {
    console.log(`sweetdesk server https://127.0.0.1:${config.port} (TLS)`)
  } else {
    console.log(`sweetdesk server http://127.0.0.1:${config.port}`)
  }

  // serve the built web app from the same origin when it exists (production packaging)
  const dist = path.resolve(config.webDist)
  if (existsSync(path.join(dist, 'index.html'))) {
    serveStaticApp(dist)
    console.log(`  web: serving ${dist}`)
  } else if (config.production) {
    console.warn(`  web: ${dist} not found; run "pnpm --filter @sweetdesk/web build" first`)
  }

  attachWebSockets(listening as unknown as import('node:http').Server)

  // periodic cleanup of stale sessions (no browser attached / outlived relay TTL)
  setInterval(() => cleanupSessions(), 30 * 1000).unref()

  console.log(`  admin: ${config.adminUser} / ${config.production ? '***' : config.adminPassword}`)
  if (config.production) {
    console.log(`  legacy agent migration: ${config.allowLegacyEnroll ? 'enabled' : 'disabled'}`)
  } else {
    console.log(`  development enroll token: ${config.enrollToken}`)
  }
}

main().catch((err) => {
  console.error('[sweetdesk] fatal:', err)
  process.exit(1)
})
