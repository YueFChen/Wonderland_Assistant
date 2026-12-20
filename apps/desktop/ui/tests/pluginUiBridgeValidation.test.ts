import assert from 'node:assert/strict'
import test from 'node:test'
import { validatePluginUiBridgeMessage } from '../src/plugins/pluginUiBridgeValidation.ts'
import { canProvideTheme, parseProviderCall } from '../src/plugins/themeProviderBridge.ts'

const expected = {
  protocol: 'wonderland-plugin-ui',
  bridgeVersion: '1.0.0',
  pluginId: 'sample_plugin',
  contributionId: 'editor',
  nonce: 'session-nonce',
}

test('only active desktop primary activities with an explicit provider integration qualify', () => {
  const item = { kind: 'activity', status: 'ready', integrations: ['theme.provider'] } as const
  assert.ok(canProvideTheme(item, 'activity', true, false))
  assert.ok(!canProvideTheme(item, 'activity', true, true))
  assert.ok(!canProvideTheme(item, 'activity', false, false))
  assert.ok(!canProvideTheme(item, 'view', true, false))
  assert.ok(!canProvideTheme({ ...item, kind: 'view' }, 'activity', true, false))
  assert.ok(!canProvideTheme({ ...item, integrations: ['theme.followHost'] }, 'activity', true, false))
  for (const status of ['failed', 'invalid', 'disabled', 'incompatible', 'starting', 'stopped'] as const) {
    assert.ok(!canProvideTheme({ ...item, status }, 'activity', true, false))
  }
})

test('theme requests accept large images but reject identity overrides, unsupported methods and oversized presets', () => {
  const image = 'data:image/png;base64,iVBORw0KGgoA' + 'A'.repeat(2 * 1024 * 1024 - 36)
  const preset = { schemaVersion: 1, name: '夜', mode: 'dark', background: { image, color: '#112233' }, variables: { '--app-ink': '#ffffff' } }
  assert.deepEqual(parseProviderCall('core.ui.theme.preview', { preset }).preset, preset)
  assert.equal(parseProviderCall('core.ui.theme.apply', { preset }).action, 'apply')
  assert.throws(() => parseProviderCall('core.ui.theme.preview', { preset, owner: 'another' }))
  assert.throws(() => parseProviderCall('core.ui.theme.reset', { preset }))
  assert.throws(() => parseProviderCall('core.ui.theme.apply', {}))
  assert.throws(() => parseProviderCall('core.ui.theme.install', {}))
  preset.background.image += 'AAAA'
  assert.throws(() => parseProviderCall('core.ui.theme.preview', { preset }))
  assert.throws(() => parseProviderCall('core.ui.theme.preview', { preset: { ...preset, background: undefined, variables: { color: 'url(remote)' } } }))
})

test('accepts a ready message with the expected bridge identity and version', () => {
  assert.equal(validatePluginUiBridgeMessage({ ...expected, type: 'ready' }, expected), 'accept')
})

test('reports a bridge mismatch only for an otherwise matching ready message', () => {
  assert.equal(
    validatePluginUiBridgeMessage({ ...expected, bridgeVersion: '0.9.0', type: 'ready' }, expected),
    'bridge-version-mismatch',
  )
  assert.equal(
    validatePluginUiBridgeMessage({ ...expected, bridgeVersion: '0.9.0', type: 'publish' }, expected),
    'ignore',
  )
})

test('accepts a ready version from the host-negotiated compatibility range', () => {
  const current = { ...expected, bridgeVersion: '1.1.0' }
  assert.equal(
    validatePluginUiBridgeMessage(
      { ...current, bridgeVersion: '1.0.0', type: 'ready' },
      current,
      ['1.1.0', '1.0.0'],
    ),
    'accept',
  )
  assert.equal(
    validatePluginUiBridgeMessage(
      { ...current, bridgeVersion: '0.9.0', type: 'ready' },
      current,
      ['1.1.0', '1.0.0'],
    ),
    'bridge-version-mismatch',
  )
  assert.equal(
    validatePluginUiBridgeMessage(
      { ...current, bridgeVersion: '1.0.0', type: 'publish' },
      current,
      ['1.1.0', '1.0.0'],
    ),
    'ignore',
  )
})

test('ignores messages from a different contribution or nonce', () => {
  assert.equal(
    validatePluginUiBridgeMessage({ ...expected, contributionId: 'other', type: 'ready' }, expected),
    'ignore',
  )
  assert.equal(
    validatePluginUiBridgeMessage({ ...expected, nonce: 'old-session', type: 'ready' }, expected),
    'ignore',
  )
})
