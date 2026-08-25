import assert from 'node:assert/strict'
import test from 'node:test'
import { EnrollmentTickets } from './enrollment.ts'

test('enrollment tickets are tenant-bound and single-use', () => {
  const tickets = new EnrollmentTickets(1_000)
  const token = tickets.issue('tenant-a', 100)

  assert.deepEqual(tickets.consume(token, 200), { tenantId: 'tenant-a' })
  assert.equal(tickets.consume(token, 201), null)
})

test('expired enrollment tickets are rejected', () => {
  const tickets = new EnrollmentTickets(1_000)
  const token = tickets.issue('tenant-a', 100)

  assert.equal(tickets.consume(token, 1_100), null)
})
