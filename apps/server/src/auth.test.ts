import assert from 'node:assert/strict'
import test from 'node:test'
import { signRelayToken, signUserToken, verifyRelayToken, verifyUserToken } from './auth.ts'

test('user and relay tokens cannot be confused', async () => {
  const userToken = await signUserToken({
    id: 'user-admin',
    name: 'admin',
    tenantId: 'default',
    roles: ['admin'],
  })
  const relayToken = await signRelayToken({
    sid: 'session-1',
    deviceId: 'device-1',
    userId: 'user-admin',
    tenantId: 'default',
    channel: 'desktop',
    perms: { view: true, input: true, clipboardIn: true, clipboardOut: true },
  })

  assert.equal((await verifyUserToken(userToken)).id, 'user-admin')
  assert.equal((await verifyRelayToken(relayToken)).sid, 'session-1')
  await assert.rejects(verifyUserToken(relayToken))
  await assert.rejects(verifyRelayToken(userToken))
})
