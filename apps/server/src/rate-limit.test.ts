import assert from 'node:assert/strict'
import test from 'node:test'
import { FixedWindowRateLimiter, resolveClientIp } from './rate-limit.ts'

test('forwarded headers are ignored unless the proxy is trusted', () => {
  const headers = { forwardedFor: '198.51.100.8', realIp: '198.51.100.9' }
  assert.equal(resolveClientIp('127.0.0.1', headers, false), '127.0.0.1')
  assert.equal(resolveClientIp('127.0.0.1', headers, true), '198.51.100.9')
})

test('the nearest forwarded address is used when no real-ip header exists', () => {
  assert.equal(
    resolveClientIp('127.0.0.1', { forwardedFor: '203.0.113.1, 198.51.100.2' }, true),
    '198.51.100.2',
  )
})

test('fixed-window login limits reset after success or expiry', () => {
  const limiter = new FixedWindowRateLimiter(2, 1_000)
  limiter.recordFailure('client', 100)
  assert.equal(limiter.isLimited('client', 101), false)
  limiter.recordFailure('client', 102)
  assert.equal(limiter.isLimited('client', 103), true)
  assert.equal(limiter.isLimited('client', 1_100), false)

  limiter.recordFailure('client', 2_000)
  limiter.reset('client')
  assert.equal(limiter.isLimited('client', 2_001), false)
})
