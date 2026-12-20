import type { PluginRuntimeState } from '@wonderland/plugin-protocol'
import type { PluginCatalogSnapshot, PublisherChange } from './api.ts'
import { canInstallCatalogItem } from './distributionCatalogState.ts'

export type CatalogItem = PluginCatalogSnapshot['plugins'][number]

export function sameCatalog(state: PluginRuntimeState, source: string | null) {
  const origin = state.installationSource
  return origin?.kind === 'catalog' && Boolean(source) && origin.origin.toLowerCase() === source?.toLowerCase()
}

/** Compare trusted identities, never a local development package's unconfirmed key. */
export function publisherChange(item: CatalogItem, state?: PluginRuntimeState): PublisherChange | undefined {
  const previousPublicKey = state?.signature.expectedPublicKey ?? item.recordedPublisherKey
  const newPublicKey = item.entry?.signingPublicKey
  if (previousPublicKey && newPublicKey && previousPublicKey !== newPublicKey) {
    return { previousPublicKey, newPublicKey }
  }
}

export function installedUpdates(catalog: PluginCatalogSnapshot | null, states: PluginRuntimeState[] | null) {
  const updates = new Map<string, CatalogItem>()
  const batch: CatalogItem[] = []
  const unavailable = new Set<string>()
  const incompatible = new Map<string, string>()
  let eligible = 0
  if (catalog && states) {
    const items = new Map(catalog.plugins.map(item => [item.registration.id, item]))
    for (const state of states) {
      if (!sameCatalog(state, catalog.sourceUrl)) continue
      eligible++
      const item = items.get(state.manifest.id)
      if (!item?.entry || item.error || item.stale || item.installedVersion !== state.manifest.version
        || item.entry.sourceUrl !== catalog.sourceUrl || state.signature.state === 'identity_unavailable') {
        unavailable.add(state.manifest.id)
        continue
      }
      // Only the host compares semantic versions. Missing or stale actions never imply an upgrade.
      if (item.action !== 'update') continue
      if (!item.compatible) incompatible.set(item.registration.id, item.entry.version)
      if (!canInstallCatalogItem(catalog, item)) continue
      updates.set(item.registration.id, item)
      if (!publisherChange(item, state)) batch.push(item)
    }
  }
  return { updates, batch, unavailable, incompatible, eligible }
}

export function checkDue(now: number, checkedAt: number, minInterval: number, retryAt: number) {
  return now >= retryAt && (!checkedAt || now < checkedAt || now - checkedAt >= minInterval)
}
