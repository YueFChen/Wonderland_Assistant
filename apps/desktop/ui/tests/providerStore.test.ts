import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProviderStore } from '../src/theme/providerStore.ts'
import type { PluginRuntimeState } from '@wonderland/plugin-protocol'

function plugin(id = 'wla_theme_studio'): PluginRuntimeState {
  return {
    enabled: true, installation: 'installed', runtime: 'running', signature: { publicKey: 'publisher-a' },
    manifest: { id, name: 'Studio', version: '0.1.0', ui: { integrations: ['theme.provider'], contributions: [{ kind: 'activity' }] } },
  } as PluginRuntimeState
}
const owner = plugin().manifest
const preset = { schemaVersion: 1, mode: 'dark', name: 'Violet', variables: { '--app-accent': '#c0aaff' } }
function setup() {
  let saved: string | null = null
  let full = false
  const storage = {
    getItem: () => saved,
    setItem: (_: string, value: string) => { if (full) throw new Error('Quota'); saved = value },
    removeItem: () => { saved = null },
  }
  const create = () => createProviderStore(() => storage)
  const host = create()
  host.sync([plugin()])
  return { host, create, storage, fill() { full = true } }
}

test('preview expires, cannot persist by itself, and applies only on Core confirmation', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { host, storage } = setup()
  await host.request(owner, 'preview', preset)
  assert.equal(host.getSnapshot().preview?.preset.name, 'Violet')
  assert.equal(storage.getItem(), null)
  context.mock.timers.tick(45_001)
  assert.equal(host.getSnapshot().preview, null)
  const timed = host.request(owner, 'apply', preset)
  assert.equal(host.getSnapshot().confirming, true)
  assert.equal(storage.getItem(), null)
  context.mock.timers.tick(75_001)
  host.confirm()
  await assert.rejects(timed, /取消/)
  assert.equal(storage.getItem(), null)
  const applied = host.request(owner, 'apply', preset)
  host.confirm()
  assert.deepEqual(await applied, { active: true, previewing: false, preset })
  const next = host.request(owner, 'apply', { ...preset, name: 'B' })
  host.cancel(owner.id)
  await assert.rejects(next, /取消/)
  assert.equal(host.getSnapshot().active?.preset.name, 'Violet')
})

test('restart restores only an enabled, installed, matching version and publisher, including cold startup', async () => {
  const { host, create, storage } = setup()
  const applied = host.request(owner, 'apply', preset)
  host.confirm()
  await applied
  const saved = storage.getItem()!
  const restarted = create()
  restarted.sync(null)
  assert.equal(restarted.getSnapshot().active, null)
  restarted.sync([{ ...plugin(), runtime: 'stopped' }])
  assert.deepEqual(restarted.getSnapshot().active?.preset, preset)
  for (const changes of [
    [], [{ ...plugin(), enabled: false }], [{ ...plugin(), runtime: 'failed' }],
    [{ ...plugin(), installation: 'invalid' }],
    [{ ...plugin(), manifest: { ...owner, version: '0.1.1' } }],
    [{ ...plugin(), manifest: { ...owner, ui: null } }],
    [{ ...plugin(), signature: { publicKey: 'replacement' } }],
  ]) {
    storage.setItem('', saved)
    const restore = create()
    restore.sync(changes as PluginRuntimeState[])
    assert.equal(restore.getSnapshot().active, null)
    assert.equal(storage.getItem(), null)
  }
  storage.setItem('', '{')
  create().sync([plugin()])
  assert.equal(storage.getItem(), null)
})

test('providers see only their own theme, and a revoked provider cannot take over or reset another', async () => {
  const { host } = setup()
  const other = plugin('other')
  await assert.rejects(host.request(other.manifest, 'preview', preset))
  host.sync([plugin(), other])
  const applied = host.request(owner, 'apply', preset)
  host.confirm()
  await applied
  assert.deepEqual(await host.request(other.manifest, 'get'), { active: false, previewing: false, preset: null })
  await host.request(other.manifest, 'reset')
  assert.equal(host.getSnapshot().active?.id, owner.id)
  const pending = host.request(other.manifest, 'apply', preset)
  await assert.rejects(host.request(owner, 'preview', preset))
  host.sync([plugin()])
  await assert.rejects(pending, /取消/)
  host.confirm()
  assert.equal(host.getSnapshot().active?.id, owner.id)
  host.sync([])
  assert.equal(host.getSnapshot().active, null)
})

test('invalid theme, storage failure and reset preserve a working recovery path', async () => {
  const { host, storage, fill } = setup()
  const applied = host.request(owner, 'apply', preset)
  host.confirm()
  await applied
  await assert.rejects(host.request(owner, 'apply', { ...preset, variables: { '--app-ink': 'url(https://bad.invalid)' } }))
  fill()
  const pending = host.request(owner, 'apply', { ...preset, name: 'Replacement' })
  host.confirm()
  await assert.rejects(pending, /无法保存/)
  assert.equal(host.getSnapshot().active?.preset.name, 'Violet')
  await host.request(owner, 'reset')
  assert.equal(host.getSnapshot().active, null)
  assert.equal(storage.getItem(), null)
})
