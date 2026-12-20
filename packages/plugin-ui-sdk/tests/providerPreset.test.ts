import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HOST_THEME_VARIABLES, validateThemePreset } from '../src/index.ts'

const base = { schemaVersion: 1, name: ' Night ', mode: 'dark', variables: {} }

test('all shared palette slots plus desktop geometry and motion can be declared', () => {
  const variables: Record<string, string> = Object.fromEntries(HOST_THEME_VARIABLES.map(name =>
    [name, name.endsWith('-rgb') ? '1 55 128' : name.endsWith('-shadow') ? '0px 9px 20px #11111122' : '#122244']))
  Object.assign(variables, {
    '--app-blur': '12px', '--app-font-family': '微软雅黑', '--app-font-size': '16px',
    '--app-radius-panel': '32px', '--app-glow-2': 'rgba(4, 100, 220, 0.2)', '--app-time-flow': '2200ms',
  })
  const theme = validateThemePreset({ ...base, variables, effects: false,
    background: { color: '#228822', endColor: '#4c4155', opacity: 0, angle: 180, motion: 'drift' } })
  assert.equal(theme.name, 'Night')
  assert.deepEqual(theme.variables, variables)
  assert.equal(theme.background?.opacity, 0)
  assert.equal(theme.effects, false)
})

test('rejects unbounded styling, external resources, CSS escape hatches and invalid images', () => {
  for (const [name, value] of [
    ['--app-ink', 'url(https://example.org)'], ['--app-ink', '#fff;display:none'],
    ['--app-ink', 'var(--unsafe)'], ['--app-accent', 'rgba(400,0,0,0.1)'],
    ['--app-ink-rgb', '12 256 0'], ['--app-font-size', '0px'], ['--app-font-family', 'Arial;'],
    ['--app-radius-panel', '999px'], ['--app-dialog-shadow', '0 0 0 9999px red'],
    ['--app-dialog-backdrop', 'red!important'], ['--app-time-dialog', '3001ms'],
    ['--app-unknown', '#121212'], ['__proto__', '#e5e5e5'],
  ]) assert.throws(() => validateThemePreset({ ...base, variables: { [name]: value } }))
  for (const override of [
    { schemaVersion: 2 }, { mode: 'system' }, { name: '  ' }, { css: 'body{}' }, { effects: 1 },
    { variables: [] }, { variables: new Map() }, { background: { color: '#ffeecc', angle: NaN } },
  ]) assert.throws(() => validateThemePreset({ ...base, ...override }))
  for (const image of ['file:///foo', 'https://example.org', 'data:image/svg+xml;base64,AA==',
    'data:image/png;base64,invalid', 'data:image/webp;base64,UklGR' + 'A'.repeat(2 * 1024 * 1024)]) {
    assert.throws(() => validateThemePreset({ ...base, background: { color: '#000000', image } }))
  }
})
