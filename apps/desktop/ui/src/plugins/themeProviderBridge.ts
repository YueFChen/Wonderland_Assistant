import type { WorkspaceContribution } from './contributions.ts'
import { validateThemePreset } from '@wonderland/plugin-ui-sdk'

type Surface = Pick<WorkspaceContribution, 'kind' | 'status' | 'integrations'>

/** The host supplies the contribution and visibility. Neither comes from the request. */
export function canProvideTheme(item: Surface, surface: 'activity' | 'view', active: boolean, web: boolean) {
  return !web && active && surface === 'activity' && item.kind === 'activity' &&
    item.status === 'ready' && item.integrations.includes('theme.provider')
}

export function parseProviderCall(method: string, params: unknown) {
  const action = method.slice('core.ui.theme.'.length)
  if (!method.startsWith('core.ui.theme.') || (action !== 'get' && action !== 'preview' && action !== 'apply' &&
      action !== 'cancel' && action !== 'reset')) throw new Error('不支持的主题操作。')
  const needsPreset = action === 'preview' || action === 'apply'
  if (!params || typeof params !== 'object' || Object.getPrototypeOf(params) !== Object.prototype ||
      Object.keys(params).length !== Number(needsPreset) || (needsPreset && !Object.hasOwn(params, 'preset'))) {
    throw new Error('主题请求参数无效。')
  }
  // Check the bounded schema before measuring JSON. Structured clones may contain cycles or shared subtrees.
  const preset = needsPreset ? validateThemePreset((params as { preset?: unknown }).preset) : undefined
  if (needsPreset) {
    const limit = 2 * 1024 * 1024 + 16 * 1024
    const json = JSON.stringify(preset)
    if (json.length > limit || new TextEncoder().encode(json).byteLength > limit) {
      throw new Error('主题请求过大。')
    }
  }
  return { action, preset } as const
}
