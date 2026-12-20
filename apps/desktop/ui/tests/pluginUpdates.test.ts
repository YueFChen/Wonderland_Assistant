import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginRuntimeState } from '@wonderland/plugin-protocol'
import { checkDue, installedUpdates, publisherChange, type CatalogItem } from '../src/plugins/pluginUpdates.ts'
import type { PluginCatalogSnapshot } from '../src/plugins/api.ts'
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_WAKE_COOLDOWN_MS } from '../src/core/updateChecks.ts'

const origin = 'https://plugins.example'
const previousPublicKey = 'a'.repeat(64)
const newPublicKey = 'b'.repeat(64)
function installed(id: string, enabled = true): PluginRuntimeState {
  return {
    manifest: { id, version: '1.0.0' }, enabled,
    installationSource: { kind: 'catalog', origin, author: 'Test' },
    signature: { state: 'confirmed', publicKey: previousPublicKey, expectedPublicKey: previousPublicKey },
  } as PluginRuntimeState
}

function item(id: string, key = previousPublicKey): CatalogItem {
  return {
    registration: { id, visibility: 'public' },
    entry: { id, version: '1.1.0', sourceUrl: origin, signingPublicKey: key, releaseNotes: '## 修复' },
    installedVersion: '1.0.0', compatible: true, installable: true, stale: false, action: 'update',
  } as CatalogItem
}

function catalog(...plugins: CatalogItem[]): PluginCatalogSnapshot {
  return { sourceUrl: origin, plugins, status: 'ready', stale: false, credentialState: 'none' } as PluginCatalogSnapshot
}

test('current-origin updates include stopped plugins, never local, unknown, foreign, or uninstalled entries', () => {
  const local = installed('local'), foreign = installed('foreign'), unknown = installed('unknown')
  local.installationSource!.kind = 'local'
  foreign.installationSource!.origin = 'https://other.example'
  unknown.installationSource = null
  const states = [installed('active'), installed('off', false), local, foreign, unknown]
  const snapshot = catalog(...states.map(s => item(s.manifest.id)), item('gone'))
  const result = installedUpdates(snapshot, states)
  assert.equal(result.eligible, 2)
  assert.deepEqual([...result.updates.keys()], ['active', 'off'])
  assert.deepEqual(result.batch.map(s => s.registration.id), ['active', 'off'])
})

test('publisher rotation requires an individual review, including reinstallation after removal', () => {
  const rotated = item('editor', newPublicKey)
  const result = installedUpdates(catalog(rotated), [installed('editor')])
  assert.equal(result.updates.size, 1)
  assert.deepEqual(result.batch, [])
  assert.deepEqual(publisherChange(rotated, installed('editor')), { previousPublicKey, newPublicKey })
  rotated.recordedPublisherKey = previousPublicKey
  assert.deepEqual(publisherChange(rotated), { previousPublicKey, newPublicKey })
  assert.equal(publisherChange(item('editor'), installed('editor')), undefined)
  assert.equal(publisherChange(item('new')), undefined)
})

test('a stale version, invalid record, lost authorization, or cached response cannot be updated', () => {
  const state = installed('a')
  for (const patch of [
    { action: 'rollback' }, { action: 'repair' }, { action: 'install' }, { action: undefined },
    { installedVersion: '0.9.0' }, { compatible: false }, { stale: true }, { installable: false }, { entry: null },
  ] as Partial<CatalogItem>[]) {
    assert.equal(installedUpdates(catalog({ ...item('a'), ...patch }), [state]).updates.size, 0)
  }
  const snapshot = catalog(item('a'))
  snapshot.stale = true
  assert.equal(installedUpdates(snapshot, [state]).updates.size, 0)
  snapshot.stale = false
  snapshot.plugins[0].registration.visibility = 'restricted'
  assert.equal(installedUpdates(snapshot, [state]).updates.size, 0)
  snapshot.credentialState = 'valid'
  assert.equal(installedUpdates(snapshot, [state]).updates.size, 1)
  state.signature.state = 'identity_unavailable'
  assert.equal(installedUpdates(snapshot, [state]).updates.size, 0)
  assert.equal(installedUpdates(catalog(), [state]).unavailable.has('a'), true)
})

test('automatic checks enforce the hour, wake cooldown and server retry deadline', () => {
  const now = 10_000_000
  assert.equal(checkDue(now, 0, UPDATE_CHECK_INTERVAL_MS, 0), true)
  for (const interval of [UPDATE_CHECK_INTERVAL_MS, UPDATE_WAKE_COOLDOWN_MS]) {
    assert.equal(checkDue(now, now - interval + 1, interval, 0), false)
    assert.equal(checkDue(now, now - interval, interval, 0), true)
    assert.equal(checkDue(now, now - interval, interval, now + 1), false)
    assert.equal(checkDue(now, now + interval, interval, 0), true)
  }
})

test('incompatible newer versions are explained separately and not counted', () => {
  const result = installedUpdates(catalog({ ...item('maps'), compatible: false }), [installed('maps')])
  assert.equal(result.updates.size, 0)
  assert.equal(result.batch.length, 0)
  assert.equal(result.incompatible.get('maps'), '1.1.0')
})
