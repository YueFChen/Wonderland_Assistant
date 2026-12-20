import type { PluginRuntimeState, PluginUiOverride } from '@wonderland/plugin-protocol'
import type { WorkspaceContribution } from '../plugins/contributions.ts'

export type Choice = {
  slot: string
  provider: WorkspaceContribution
  target?: WorkspaceContribution
  rule?: PluginUiOverride
  token: string
  persistent: boolean
  issue?: string
}

export const storageKey = 'wonderland.ui.grants.v1'
export const shellSlot = 'shell'
export type Grants = Map<string, string>

// Match Rust SemVer precedence, including numeric prerelease identifiers and ignored build metadata.
function parseVersion(version: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.exec(version)
  if (!match) return null
  const pre = match[4]?.split('.')
  const numbers = match.slice(1, 4)
  if (pre?.some(v => /^0\d+$/.test(v)) || numbers.some(n => BigInt(n) > 18446744073709551615n)) return null
  return { numbers, pre }
}

function comparePart(a: string, b: string) {
  const numericA = /^\d+$/.test(a)
  const numericB = /^\d+$/.test(b)
  if (numericA !== numericB) return numericA ? -1 : 1
  if (numericA && a.length !== b.length) return a.length - b.length
  return a === b ? 0 : a < b ? -1 : 1
}

type Version = NonNullable<ReturnType<typeof parseVersion>>
function compare(a: Version, b: Version) {
  for (let i = 0; i < 3; i++) {
    const result = comparePart(a.numbers[i], b.numbers[i])
    if (result) return result
  }
  if (!a.pre || !b.pre) return Number(Boolean(b.pre)) - Number(Boolean(a.pre))
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const result = comparePart(a.pre[i], b.pre[i])
    if (result) return result
  }
  return a.pre.length - b.pre.length
}

export function supported(version: string, min: string, max: string) {
  const v = parseVersion(version), lo = parseVersion(min), hi = parseVersion(max)
  return Boolean(v && lo && hi && compare(v, lo) >= 0 && compare(v, hi) < 0)
}

function identity(item: WorkspaceContribution) {
  const state = item.state
  return [item.id, state.manifest.version, state.signature.state, state.signature.publicKey,
    state.packageDigest ?? state.lifecycle?.packageRevision ?? 0]
}

export function available(state: PluginRuntimeState) {
  return state.installation === 'installed' && state.enabled && state.runtime !== 'failed' && state.runtime !== 'stopping'
}

// Stored grants are compared against a fresh catalog. Never use a saved method name or target for routing.
export function choicesFor(items: WorkspaceContribution[]): Choice[] {
  const byId = new Map(items.map(item => [item.id, item]))
  const choices: Choice[] = []
  for (const provider of items) {
    if (provider.kind !== 'activity') continue
    const base = { provider, persistent: Boolean(provider.state.packageDigest),
      issue: available(provider.state) ? undefined : '请先安装并启用界面插件' }
    if (provider.integrations.includes('ui.shell')) {
      choices.push({ ...base, slot: shellSlot, token: JSON.stringify([shellSlot, identity(provider)]) })
    }
    if (!provider.integrations.includes('ui.override')) continue
    for (const rule of provider.state.manifest.ui?.overrides ?? []) {
      const slot = rule.pluginId + '/' + rule.contributionId
      const target = byId.get(slot)
      const issue = base.issue ?? (!target ? '未找到目标入口'
        : !available(target.state) ? '目标插件未启用或不可用'
        : !supported(target.state.manifest.version, rule.minVersion, rule.maxVersionExclusive) ? '目标版本不兼容'
        : target.pluginId === provider.pluginId || !rule.methods.length || rule.methods.some(m => m.startsWith('core.'))
          ? '接管声明无效' : undefined)
      choices.push({ ...base, slot, rule, target, issue, persistent: base.persistent && Boolean(target?.state.packageDigest),
        token: JSON.stringify([slot, identity(provider), target && identity(target), rule.minVersion, rule.maxVersionExclusive, rule.methods]) })
    }
  }
  return choices
}

export function readGrants(storage: () => Pick<Storage, 'getItem'>): Grants {
  try {
    const data: unknown = JSON.parse(storage().getItem(storageKey) ?? '[]')
    if (Array.isArray(data) && data.every(pair => Array.isArray(pair) && pair.length === 2 &&
      pair.every(value => typeof value === 'string'))) return new Map(data)
  } catch { /* Damaged or inaccessible preferences start the official UI. */ }
  return new Map()
}

export function activeChoices(choices: Choice[], grants: Grants) {
  const active = new Map<string, Choice>()
  for (const choice of choices) {
    if (!choice.issue && grants.get(choice.slot) === choice.token) active.set(choice.slot, choice)
  }
  return active
}

export function getParams(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw new Error('界面请求参数不正确。')
  return value as Record<string, unknown>
}

export type Viewport = { x: number; y: number; width: number; height: number }
export function parseViewport(rect: unknown): Viewport | null {
  if (rect === null) return null
  const { x, y, width, height } = getParams(rect)
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || ![x, y, width, height].every(v => Number.isFinite(v) && v >= 0 && v <= 32768)
    || width < 1 || height < 1) throw new Error('无效的插件界面区域。')
  return { x, y, width, height }
}

export function validRoute(path: unknown, items: WorkspaceContribution[]): path is string {
  return typeof path === 'string' && (['/', '/workspace', '/workspace/settings', '/workspace/plugins/install',
    '/workspace?view=plugins'].includes(path) || items.some(item => item.kind === 'activity' && item.href === path && available(item.state)))
}
