import assert from 'node:assert/strict'
import { test } from 'node:test'
import { syncHomeNotifications } from '../src/core/homeNotifications.ts'

const prefix = 'core-update:'
const update = { id: prefix + '1', title: 'Update', message: '', createdAt: 1 }
const other = { ...update, id: 'other' }

test('a proxy change withdraws the update until rechecked, preserving unrelated notices', () => {
  const dismissed = new Set<string>()
  const notices = syncHomeNotifications([other], prefix, update, dismissed)
  assert.deepEqual(notices, [update, other])
  assert.equal(syncHomeNotifications(notices, prefix, { ...update, createdAt: 2 }, dismissed), notices)
  const corrected = { ...update, message: 'Corrected release notes' }
  assert.deepEqual(syncHomeNotifications(notices, prefix, corrected, dismissed), [corrected, other])
  const withdrawn = syncHomeNotifications(notices, prefix, null, dismissed)
  assert.deepEqual(withdrawn, [other])
  assert.deepEqual(syncHomeNotifications(withdrawn, prefix, update, dismissed), notices)
})

test('manual dismissal survives invalidation but does not suppress newer versions or the next session', () => {
  const dismissed = new Set([update.id])
  const withdrawn = syncHomeNotifications([other], prefix, null, dismissed)
  assert.deepEqual(syncHomeNotifications(withdrawn, prefix, update, dismissed), [other])
  const next = { ...update, id: prefix + '2' }
  const newer = syncHomeNotifications(withdrawn, prefix, next, dismissed)
  assert.deepEqual(newer, [next, other])
  assert.deepEqual(syncHomeNotifications(newer, prefix, update, dismissed), [other])
  assert.deepEqual(syncHomeNotifications(newer, prefix, update, new Set()), [update, other])
})
