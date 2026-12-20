import assert from 'node:assert/strict'
import test from 'node:test'
import { allowsExtension, extensionMethod, ExtensionCalls, ExtensionHeartbeat } from '../src/plugins/extensionBridge.ts'
import type { SurfaceExtension } from '../src/shell/surface.ts'

test('only the matching installed desktop activity can use the designated extension namespace', () => {
  const item = { kind: 'activity', status: 'ready', integrations: ['ui.shell'] } as const
  assert.ok(allowsExtension(item, 'activity', 'shell', false))
  assert.ok(!allowsExtension(item, 'view', 'shell', false))
  assert.ok(!allowsExtension({ ...item, kind: 'view' }, 'activity', 'shell', false))
  assert.ok(!allowsExtension(item, 'activity', 'shell', true))
  assert.ok(!allowsExtension(item, 'activity', 'override', false))
  for (const status of ['invalid', 'disabled', 'incompatible', 'failed', 'starting'] as const) {
    assert.ok(!allowsExtension({ ...item, status }, 'activity', 'shell', false))
  }
  assert.ok(extensionMethod('shell', 'core.ui.shell.viewport'))
  assert.ok(extensionMethod('override', 'core.ui.override.call'))
  for (const method of ['core.ui.shell.get', 'core.ui.theme.apply', 'core.ui.override_anything', 'foo.read']) {
    assert.ok(!extensionMethod('override', method))
  }
})

test('hidden frames do not lose heartbeats, visible unresponsive frames time out', () => {
  const heart = new ExtensionHeartbeat()
  assert.equal(heart.tick(false), 'ping')
  for (let i = 0; i < 20; i++) assert.equal(heart.tick(true), 'wait')
  for (let i = 0; i < 3; i++) assert.equal(heart.tick(false), 'ping')
  assert.equal(heart.tick(false), 'failed')
  heart.reset()
  assert.equal(heart.tick(false), 'ping')
})

test('reload and hide cancel original requests and discard late results even after ID reuse', async () => {
  const replies: unknown[] = [], cancelled: string[] = [], errors: unknown[] = []
  const finish: Array<(value: unknown) => void> = []
  const extension: SurfaceExtension = {
    kind: 'override',
    request: (method, params, id, timeout) => {
      assert.deepEqual([method, params, id, timeout], ['core.ui.override.call', { method: 'read' }, 'req', 500])
      return new Promise(resolve => finish.push(resolve))
    },
    cancel: id => cancelled.push(id),
    onFailure() {}, onReady() {},
  }
  const calls = new ExtensionCalls()
  const run = () => calls.run(extension, 'req', 'core.ui.override.call', { method: 'read' }, 500,
    result => replies.push(result), error => errors.push(error))
  const first = run()
  calls.clear()
  const second = run()
  finish[0]('stale')
  await first
  assert.ok(calls.has('req'))
  finish[1]('fresh')
  await second
  const third = run()
  calls.clear(true)
  finish[2]('hidden')
  await third
  assert.deepEqual(cancelled, ['req', 'req'])
  assert.deepEqual(replies, ['fresh'])
  assert.equal(errors.length, 1)
  assert.equal(calls.has('req'), false)
})
