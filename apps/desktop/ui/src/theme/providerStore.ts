import type { PluginRuntimeState } from '@wonderland/plugin-protocol'
import { validateThemePreset, type ThemePreset, type ThemeProviderStatus } from '@wonderland/plugin-ui-sdk'

type Owner = { id: string; version: string }
type Provider = Owner & { name: string; publisher: string | null }
type Selection = Provider & { preset: ThemePreset }
type Action = 'get' | 'preview' | 'apply' | 'cancel' | 'reset'
type StoreView = {
  active: Selection | null
  preview: Selection | null
  confirming: boolean
  expiresAt: number
}

const storageKey = 'wonderland.theme.provider.v1'
const sameOwner = (a: Owner | null | undefined, b: Owner) => a?.id === b.id && a.version === b.version
const previewTime = 45_000
const confirmTime = 75_000

/** A preset is data. Restoring it never starts a plugin or grants a frame new privileges. */
export function createProviderStore(storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  let providers = new Map<string, Provider>()
  let snapshot: StoreView = { active: null, preview: null, confirming: false, expiresAt: 0 }
  let loaded = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { resolve: (state: ThemeProviderStatus) => void; reject: (reason: Error) => void } | undefined
  const listeners = new Set<() => void>()
  const publish = (patch: Partial<StoreView>) => {
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener()
  }
  const status = (owner: Owner): ThemeProviderStatus => {
    const active = sameOwner(snapshot.active, owner)
    const previewing = sameOwner(snapshot.preview, owner)
    return { active, previewing, preset: (previewing ? snapshot.preview : active ? snapshot.active : null)?.preset ?? null }
  }
  const matches = (selection: Selection) => {
    const current = providers.get(selection.id)
    return sameOwner(current, selection) && current?.publisher === selection.publisher
  }
  const removeSaved = () => {
    try { storage().removeItem(storageKey) } catch { /* Always let the user restore the current window. */ }
  }
  const cancel = (id?: string) => {
    if (!snapshot.preview || (id !== undefined && snapshot.preview.id !== id)) return
    clearTimeout(timer)
    const request = pending
    pending = undefined
    publish({ preview: null, confirming: false, expiresAt: 0 })
    request?.reject(new Error('已取消应用主题。'))
  }
  const reset = () => {
    cancel()
    removeSaved()
    publish({ active: null })
  }
  const confirm = () => {
    const selection = snapshot.preview
    if (!pending || !selection || !matches(selection) || Date.now() >= snapshot.expiresAt) {
      cancel()
      return
    }
    const request = pending
    pending = undefined
    clearTimeout(timer)
    try {
      storage().setItem(storageKey, JSON.stringify(selection))
    } catch {
      cancel()
      request.reject(new Error('无法保存主题，请缩小背景图片或检查本地存储空间。'))
      return
    }
    publish({ active: selection, preview: null, confirming: false, expiresAt: 0 })
    request.resolve(status(selection))
  }
  const sync = (states: readonly PluginRuntimeState[] | null, failed = false) => {
    providers = new Map()
    if (failed || !states) {
      cancel()
      loaded = false
      if (snapshot.active) publish({ active: null })
      return
    }
    for (const state of states) {
      const { id, name, version, ui } = state.manifest
      if (!state.enabled || state.installation !== 'installed' || state.runtime === 'failed' ||
          !ui?.integrations.includes('theme.provider') || !ui.contributions.some(c => c.kind === 'activity')) continue
      providers.set(id, { id, name, version, publisher: state.signature.publicKey ?? null })
    }
    if (snapshot.preview && !matches(snapshot.preview)) cancel()
    if (snapshot.active && !matches(snapshot.active)) reset()
    if (loaded) return
    loaded = true
    try {
      const raw = storage().getItem(storageKey)
      if (!raw) return
      const saved: Selection = JSON.parse(raw)
      const provider = providers.get(saved.id)
      if (provider && matches(saved)) {
        publish({ active: { ...provider, preset: validateThemePreset(saved.preset) } })
      } else if (!states.some(s => s.manifest.id === saved.id && s.installation === 'checking')) {
        removeSaved()
      } else {
        loaded = false
      }
    } catch { removeSaved() }
  }

  const request = async (owner: Owner, action: Action, input?: unknown): Promise<ThemeProviderStatus> => {
    const provider = providers.get(owner.id)
    if (!provider || !sameOwner(provider, owner)) throw new Error('主题插件未获授权或已不可用。')
    if (action === 'get') return status(owner)
    if (action === 'cancel' || action === 'reset') {
      cancel(owner.id)
      if (action === 'reset' && sameOwner(snapshot.active, owner)) {
        removeSaved()
        publish({ active: null })
      }
      return status(owner)
    }
    if (action !== 'preview' && action !== 'apply') throw new Error('不支持的主题操作。')
    if (pending) throw new Error('请先处理当前主题确认。')
    const preview = { ...provider, preset: validateThemePreset(input) }
    const duration = action === 'preview' ? previewTime : confirmTime
    clearTimeout(timer)
    timer = setTimeout(() => cancel(), duration)
    const expiresAt = Date.now() + duration
    if (action === 'preview') {
      publish({ preview, confirming: false, expiresAt })
      return status(owner)
    }
    return new Promise((resolve, reject) => {
      pending = { resolve, reject }
      publish({ preview, confirming: true, expiresAt })
    })
  }
  return {
    sync, request, confirm, cancel, reset,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const providerStore = createProviderStore(() => window.localStorage)
export const requestProviderTheme = providerStore.request
export const cancelProviderPreview = providerStore.cancel
