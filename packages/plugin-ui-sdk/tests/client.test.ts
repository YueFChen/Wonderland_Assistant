import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createPluginHostClient, UI_BRIDGE_PROTOCOL, UI_BRIDGE_VERSION, type PluginHostClient } from '../src/index.ts'
import { createRequestId } from '../src/requestId.ts'

const clients: PluginHostClient[] = []
const globals = new Map(['window', 'document', 'crypto'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))

afterEach(() => {
  clients.splice(0).forEach(client => client.dispose())
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

function surface(kind = 'activity') {
  const variables = new Map<string, string>()
  const sent: Record<string, unknown>[] = []
  const opened: unknown[][] = []
  const parent = { postMessage: (message: Record<string, unknown>) => sent.push(message) }
  const frame = Object.assign(new EventTarget(), { location: { search: '?wonderlandContribution=main&wonderlandSurface=' + kind }, parent,
    open: (...args: unknown[]) => { opened.push(args); return null },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: frame })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: Object.assign(new EventTarget(), { documentElement: { style: {
    setProperty: (key: string, value: string) => variables.set(key, value), removeProperty: (key: string) => variables.delete(key),
  } } }) })
  const client = createPluginHostClient('editor')
  clients.push(client)
  let nonce = 'session-one'
  const message = (value: Record<string, unknown>, origin = 'https://core.example') => frame.dispatchEvent(Object.assign(new Event('message'), {
    source: parent, origin, data: { protocol: UI_BRIDGE_PROTOCOL, bridgeVersion: UI_BRIDGE_VERSION, pluginId: 'editor', contributionId: 'main', nonce, ...value },
  }))
  message({ type: 'host_init' })
  return { client, sent, opened, message, variables, reload: () => { nonce = 'session-two'; message({ type: 'host_init' }) } }
}

test('shell methods use typed parameters and accept only authenticated shell snapshots', async () => {
  const frame = surface('shell')
  const { shell, override } = frame.client
  assert.equal(frame.client.surface, 'shell')
  await assert.rejects(override.get(), { code: 'PERMISSION_DENIED' })
  const state = { route: '/', theme: 'dark', version: '0.2.3', plugins: [], notifications: [], updateCount: 0, updateAvailable: false }
  const update = { type: 'host_context', context: { shell: state } }
  frame.message(update)
  const received: string[] = []
  const stop = await shell.onChange(next => received.push(next.route))
  frame.message(update, 'https://other.example')
  frame.message({ ...update, nonce: 'not-valid' })
  frame.message({ type: 'host_context', context: { shell: { ...state, route: '/workspace' } } })
  stop()
  frame.message(update)
  assert.deepEqual(received, ['/', '/workspace'])
  const rect = { x: 5, y: 10, width: 800, height: 500 }
  for (const [name, invoke, params] of [
    ['get', () => shell.get(), {}],
    ['navigate', () => shell.navigate('/workspace'), { path: '/workspace' }],
    ['viewport', () => shell.setViewport(rect), { rect }],
    ['viewport', () => shell.setViewport(null), { rect: null }],
    ['window', () => shell.window('maximize'), { action: 'maximize' }],
    ['builtin', () => shell.openBuiltin('interfaces'), { page: 'interfaces' }],
    ['enable', () => shell.setEnabled('sample', false), { pluginId: 'sample', enabled: false }],
    ['theme', () => shell.setTheme('dark'), { mode: 'dark' }],
    ['check', () => shell.checkUpdates(), {}],
    ['reset', () => shell.reset(), {}],
  ] as const) {
    const promise = invoke()
    await Promise.resolve()
    const call = frame.sent.at(-1)!
    assert.equal(call.method, 'core.ui.shell.' + name)
    assert.deepEqual(call.params, params)
    frame.message({ type: 'result', requestId: call.requestId, result: name === 'get' ? state : undefined })
    assert.deepEqual(await promise, name === 'get' ? state : undefined)
  }
})

test('override calls forward deadlines and cancellation and report only generic runtime faults', async () => {
  const frame = surface('override')
  assert.equal(frame.client.surface, 'override')
  await assert.rejects(frame.client.shell.get(), { code: 'PERMISSION_DENIED' })
  const api = frame.client.override
  const pending = api.get()
  await Promise.resolve()
  const request = frame.sent.at(-1)!
  assert.equal(request.method, 'core.ui.override.get')
  frame.message({ type: 'result', requestId: request.requestId, result: { methods: ['editor.list'] } })
  assert.deepEqual((await pending).methods, ['editor.list'])
  const controller = new AbortController()
  const call = api.call('editor.list', { limit: 10 }, { timeoutMs: 12000, signal: controller.signal })
  await Promise.resolve()
  const sent = frame.sent.at(-1)!
  assert.equal(sent.method, 'core.ui.override.call')
  assert.deepEqual(sent.params, { method: 'editor.list', params: { limit: 10 } })
  assert.equal(sent.timeoutMs, 12000)
  controller.abort()
  await assert.rejects(call, { code: 'CANCELLED' })
  assert.equal(frame.sent.at(-1)?.type, 'cancel')
  frame.message({ type: 'ping' })
  assert.equal(frame.sent.at(-1)?.type, 'heartbeat')
  window.dispatchEvent(new Event('unhandledrejection'))
  window.dispatchEvent(new Event('error'))
  assert.equal(frame.sent.filter(value => value.type === 'surface_error').length, 1)
  frame.client.dispose()
  const total = frame.sent.length
  frame.message({ type: 'ping' })
  assert.equal(frame.sent.length, total)
})

test('standard activities do not participate in extension liveness or state', async () => {
  const frame = surface()
  assert.equal(frame.client.surface, 'standard')
  await assert.rejects(frame.client.shell.get(), { code: 'PERMISSION_DENIED' })
  await assert.rejects(frame.client.override.get(), { code: 'PERMISSION_DENIED' })
  frame.message({ type: 'ping' })
  window.dispatchEvent(new Event('error'))
  assert.deepEqual(frame.sent.map(m => m.type), ['ready'])
})

test('opt-in theme sync carries component colors and clears the custom palette on preset or unsubscribe', async () => {
  const frame = surface(), themes: unknown[] = []
  const stop = await frame.client.followHostTheme(theme => themes.push(theme))
  frame.message({ type: 'host_context', context: { theme: { resolved: 'light', variables: { '--app-ink': '#202020', '--app-sidebar-surface': '#f8f4e8', '--app-radius-panel': '99px', '--background-image': 'url(private-image)' } } } })
  assert.equal(frame.variables.get('--app-sidebar-surface'), '#f8f4e8')
  assert.equal(frame.variables.has('--app-radius-panel'), false)
  assert.equal(frame.variables.has('--background-image'), false)
  frame.message({ type: 'host_context', context: { theme: { resolved: 'dark' } } })
  assert.equal(frame.variables.size, 0)
  frame.message({ type: 'host_context', context: { theme: { resolved: 'light', variables: { '--app-ink': '#111111' } } } })
  stop()
  assert.equal(frame.variables.size, 0)
  assert.equal(themes.length, 3)
})

test('late theme listeners receive the latest sample, but an unrelated origin cannot recolor a plugin', async () => {
  const frame = surface()
  frame.message({ type: 'host_context', context: { theme: { resolved: 'light', variables: { '--app-ink': '#111111' } } } })
  assert.equal(frame.variables.size, 0)
  await frame.client.followHostTheme(() => {})
  assert.equal(frame.variables.get('--app-ink'), '#111111')
  frame.message({ type: 'host_context', context: { theme: { resolved: 'dark', variables: { '--app-ink': '#ffffff' } } } }, 'https://other.example')
  assert.equal(frame.variables.get('--app-ink'), '#111111')
})

test('theme provider calls use the current frame, allow confirmation and settle on replies or reload', async () => {
  const frame = surface()
  const api = frame.client.themeProvider
  const preset = { schemaVersion: 1, name: 'Slate', mode: 'dark', variables: {} } as const
  for (const action of ['get', 'preview', 'cancel', 'apply', 'reset'] as const) {
    const hasPreset = action === 'apply' || action === 'preview'
    const result = hasPreset ? api[action](preset) : api[action]()
    await Promise.resolve()
    const call = frame.sent.at(-1)!
    assert.equal(call.type, 'call')
    assert.equal(call.method, 'core.ui.theme.' + action)
    assert.deepEqual(call.params, hasPreset ? { preset } : {})
    if (action === 'apply') assert.ok(Number(call.timeoutMs) >= 90_000)
    const status = { active: action === 'apply', previewing: action === 'preview', preset: hasPreset ? preset : null }
    frame.message({ type: 'result', requestId: call.requestId, result: status })
    assert.deepEqual(await result, status)
  }
  const denied = api.preview(preset)
  await Promise.resolve()
  frame.message({ type: 'error', requestId: frame.sent.at(-1)!.requestId, error: { code: 'PERMISSION_DENIED' } })
  await assert.rejects(denied, { code: 'PERMISSION_DENIED' })
  const pending = api.apply(preset)
  frame.reload()
  await assert.rejects(pending, { code: 'SURFACE_RELOADED' })
})

test('preferences reuse call/result and old Core reports an unsupported host method', async () => {
  const frame = surface()
  const result = frame.client.preferences.get('layout')
  await Promise.resolve()
  const call = frame.sent.find((message) => message.type === 'call')!
  assert.equal(call.method, 'core.ui.preferences.get')
  assert.deepEqual(call.params, { key: 'layout' })
  frame.message({ type: 'error', requestId: call.requestId, error: { code: 'METHOD_NOT_FOUND' } })
  await assert.rejects(result, { code: 'HOST_METHOD_UNSUPPORTED' })
})

test('reload, cancellation and disposal settle calls without a default timeout', async () => {
  const frame = surface()
  const first = frame.client.callWithId('slow', {}, 'first')
  const reloaded = assert.rejects(first.promise, { code: 'SURFACE_RELOADED' })
  await Promise.resolve()
  frame.reload()
  await reloaded
  const second = frame.client.callWithId('slow', {}, 'second')
  const cancelled = assert.rejects(second.promise, { code: 'CANCELLED' })
  frame.client.cancel('second')
  await cancelled
  const third = frame.client.call('slow')
  const closed = assert.rejects(third, { code: 'CONTRIBUTION_CLOSED' })
  frame.client.dispose()
  await closed
})

test('a reply from another parent origin cannot finish a valid call', async () => {
  const frame = surface()
  const result = frame.client.callWithId('load', {}, 'origin-test')
  await Promise.resolve()
  frame.message({ type: 'result', requestId: 'origin-test', result: 'wrong' }, 'https://other.example')
  frame.message({ type: 'result', requestId: 'origin-test', result: 'right' })
  assert.equal(await result.promise, 'right')
})

test('cancelled UI command results cannot be delivered after a cooperative abort', async () => {
  const frame = surface()
  let finish!: (value: string) => void
  let signal: AbortSignal | undefined
  await frame.client.onCommand((command) => { signal = command.signal; return new Promise<string>((resolve) => { finish = resolve }) })
  frame.message({ type: 'command', requestId: 'command', commandId: 'export', input: {} })
  await Promise.resolve()
  frame.message({ type: 'command_cancel', requestId: 'command' })
  assert.equal(signal?.aborted, true)
  finish('late')
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.equal(frame.sent.some((message) => message.type === 'command_result'), false)
})

test('external links disconnect their opener and preserve the HTTP(S) contract', () => {
  const frame = surface()
  frame.client.openExternal('https://example.com/tool')
  assert.deepEqual(frame.opened[0], ['https://example.com/tool', '_blank', ',noopener,noreferrer'])
  assert.throws(() => frame.client.openExternal('javascript:alert(1)'), { code: 'INVALID_INPUT' })
})

test('LAN HTTP identifiers use secure random bytes without randomUUID', () => {
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: (bytes: Uint8Array) => { bytes.fill(42); return bytes } } })
  assert.equal(createRequestId(), '2a'.repeat(16))
})
