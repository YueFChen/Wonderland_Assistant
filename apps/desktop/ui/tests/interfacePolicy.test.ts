import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceContribution } from '../src/plugins/contributions.ts'
import { activeChoices, choicesFor, parseViewport, readGrants, supported, validRoute } from '../src/shell/policy.ts'

function item(id: string, provider = false) {
  return {
    id: id + '/main', pluginId: id, contributionId: 'main', href: '/workspace/plugin/' + id + '/main',
    kind: 'activity', integrations: provider ? ['ui.shell', 'ui.override'] : [], status: 'ready',
    state: {
      enabled: true, installation: 'installed', runtime: 'stopped',
      lifecycle: { packageRevision: 3 }, packageDigest: 'a'.repeat(64), signature: { state: 'verified', publicKey: 'key' },
      manifest: { id, version: '1.0.0', ui: { overrides: provider ? [
        { pluginId: 'target', contributionId: 'main', minVersion: '1.0.0', maxVersionExclusive: '2.0.0', methods: ['tasks.list'] },
      ] : [] } },
    },
  } as WorkspaceContribution
}

test('desktop and individual activities can independently select different providers', () => {
  const first = item('first', true), second = item('second', true), target = item('target')
  const choices = choicesFor([first, second, target])
  assert.equal(choices.length, 4)
  assert.equal(activeChoices(choices, new Map()).size, 0)
  const selected = new Map([['shell', choices[0].token], [target.id, choices[3].token]])
  const active = activeChoices(choices, selected)
  assert.equal(active.get('shell')?.provider, first)
  assert.equal(active.get(target.id)?.provider, second)
  assert.equal(active.get(target.id)?.target, target)
  assert.ok(choices.every(c => c.persistent))
  assert.equal(activeChoices(choices, new Map([['shell', choices[3].token]])).size, 0)
})

test('a grant binds both packages, publisher, method list, availability and range but survives process revision reset', () => {
  const provider = item('studio', true), target = item('target')
  const choices = choicesFor([provider, target])
  const grants = new Map(choices.map(c => [c.slot, c.token]))
  const match = () => activeChoices(choicesFor([provider, target]), grants)
  target.state.lifecycle!.packageRevision = 0
  assert.equal(match().size, 2)
  target.state.packageDigest = 'b'.repeat(64)
  assert.deepEqual([...match().keys()], ['shell'])
  target.state.packageDigest = 'a'.repeat(64)
  target.state.enabled = false
  assert.equal(match().size, 1)
  target.state.enabled = true
  target.state.manifest.version = '2.0.0'
  assert.ok(choicesFor([provider, target])[1].issue)
  target.state.manifest.version = '1.0.0'
  provider.state.manifest.ui!.overrides![0].methods.push('tasks.delete')
  assert.equal(match().size, 1)
  provider.state.manifest.ui!.overrides![0].methods.pop()
  provider.state.signature.publicKey = 'other'
  assert.equal(match().size, 0)
  provider.state.signature.publicKey = 'key'
  provider.state.runtime = 'failed'
  assert.equal(match().size, 0)
  provider.state.runtime = 'stopped'
  provider.state.packageDigest = null
  assert.ok(choicesFor([provider, target]).every(c => !c.persistent))
  assert.equal(match().size, 0)
})

test('missing targets, core methods, disabled providers and malformed storage never authorize a replacement', () => {
  const provider = item('studio', true), target = item('target')
  const unavailable = (items: WorkspaceContribution[]) => {
    const choices = choicesFor(items)
    const grants = new Map(choices.map(c => [c.slot, c.token]))
    assert.ok(!activeChoices(choices, grants).has(target.id))
  }
  unavailable([provider])
  provider.state.manifest.ui!.overrides![0].methods = ['core.ui.shell.get']
  unavailable([provider, target])
  provider.state.enabled = false
  assert.ok(choicesFor([provider, target]).every(c => c.issue))
  for (const raw of ['not JSON', '[null]', '[["shell",42]]', '{"shell":"first"}']) {
    assert.equal(readGrants(() => ({ getItem: () => raw })).size, 0)
  }
  assert.equal(readGrants(() => { throw Error('offline') }).size, 0)
})

test('SemVer precedence treats bounds, prereleases, metadata and large components as Rust does', () => {
  const valid = (value: string) => supported(value, '1.0.0-beta.2', '2.0.0')
  for (const v of ['1.0.0', '1.0.0-beta.10+foo', '1.0.0-beta.2', '2.0.0-rc.1']) assert.ok(valid(v))
  for (const v of ['1', '1.0.0-beta.1', '1.0.0-beta.02', '01.0.0', '2.0.0+release', '1.18446744073709551616.0']) assert.ok(!valid(v))
  assert.ok(supported('1.9007199254740993.0', '1.9007199254740993.0', '1.9007199254740994.0'))
})

test('only Core routes and registered activities are navigable and geometry cannot inject CSS', () => {
  const target = item('target')
  for (const path of ['/', '/workspace/settings', '/workspace?view=plugins', target.href]) assert.ok(validRoute(path, [target]))
  target.state.enabled = false
  for (const path of [target.href, '/workspace/../settings', 'https://example.org', null, {}]) assert.ok(!validRoute(path, [target]))
  const rect = { x: 12, y: 42, width: 900, height: 300 }
  assert.deepEqual(parseViewport({ ...rect, zIndex: 99999 }), rect)
  assert.equal(parseViewport(null), null)
  for (const value of [NaN, Infinity, -1, 0, '100%', 40000]) assert.throws(() => parseViewport({ ...rect, width: value }))
})
