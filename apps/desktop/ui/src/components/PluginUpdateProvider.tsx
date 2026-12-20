import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { isWebClient, listen } from '../core/transport'
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_WAKE_COOLDOWN_MS } from '../core/updateChecks'
import { pluginApi, usePlugins } from '../plugins/api'
import { createDistributionCatalogState } from '../plugins/distributionCatalogState'
import { pluginManagement } from '../plugins/managementState'
import { checkDue, installedUpdates, type CatalogItem } from '../plugins/pluginUpdates'
import { CatalogInstallDialog } from './CatalogInstallDialog'

function createCatalog() {
  return createDistributionCatalogState({ settings: pluginApi.distributionSettings, catalog: pluginApi.catalog, configure: pluginApi.configureDistribution })
}

interface UpdateContext extends ReturnType<typeof installedUpdates> {
  store: ReturnType<typeof createCatalog>
  snapshot: ReturnType<ReturnType<typeof createCatalog>['getSnapshot']>
  browse: (updatesOnly: boolean) => () => void
  reviewInstall: (item: CatalogItem) => void
  check: () => void
}

const webStore = createCatalog()
const PluginUpdateContext = createContext<UpdateContext>({
  ...installedUpdates(null, null), store: webStore, snapshot: webStore.getSnapshot(),
  browse: () => () => {}, reviewInstall: () => {}, check: () => {},
})

export function usePluginUpdates() {
  return useContext(PluginUpdateContext)
}

export function PluginUpdateProvider({ children }: { children: ReactNode }) {
  if (isWebClient) return children
  return <DesktopUpdates>{children}</DesktopUpdates>
}

function DesktopUpdates({ children }: { children: ReactNode }) {
  const [store] = useState(createCatalog)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { states, setStates } = usePlugins()
  const [review, setReview] = useState<CatalogItem | null>(null)
  const browsing = useRef<'all' | 'updates' | null>(null)
  const result = useMemo(() => installedUpdates(snapshot.catalog, states), [snapshot.catalog, states])
  const onlinePlugins = states?.some(s => s.installationSource?.kind === 'catalog')
  const expiresAt = snapshot.settings?.credentialState === 'valid' ? snapshot.settings.expiresAt : null
  const activeReview = review && snapshot.catalog?.plugins.includes(review) ? review : null

  useEffect(() => {
    if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) return
    let timer: number
    const expire = () => {
      window.clearTimeout(timer)
      const remaining = Date.parse(expiresAt) - Date.now()
      if (remaining <= 0) store.expire()
      else timer = window.setTimeout(expire, Math.min(remaining, 2_000_000_000))
    }
    expire()
    window.addEventListener('focus', expire)
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', expire) }
  }, [store, expiresAt])

  // All surfaces share one ordered snapshot. A full catalog read is only requested by the browser.
  const check = useCallback(() => {
    const current = store.getSnapshot()
    if (!current.loading && !current.saving && !pluginManagement.getSnapshot()) {
      void store.refresh(browsing.current !== 'all')
    }
  }, [store])
  const browse = useCallback((updatesOnly: boolean) => {
    browsing.current = updatesOnly ? 'updates' : 'all'
    const current = store.getSnapshot()
    if (!current.saving && !(current.loading && (!current.installedOnly || updatesOnly))
      && (!updatesOnly || !current.catalog || current.catalog.stale)) void store.refresh(updatesOnly)
    return () => { browsing.current = null }
  }, [store])

  useEffect(() => {
    let active = true
    let stop: (() => void) | undefined
    let pending = false
    const unsubscribe = pluginManagement.subscribe(() => {
      if (pending && !pluginManagement.getSnapshot()) { pending = false; check() }
    })
    void listen('plugins:distribution-changed', () => {
      if (!active || store.getSnapshot().saving) return
      store.reset()
      setReview(null)
      // Desktop and CLI installs can each invalidate the catalog. Defer reads through a batch.
      if (pluginManagement.getSnapshot()) pending = true
      else check()
    }).then(dispose => { if (active) stop = dispose; else dispose() }).catch(() => {})
    return () => { active = false; stop?.(); unsubscribe() }
  }, [store, check])

  useEffect(() => {
    if (!onlinePlugins || activeReview) return
    const run = (interval: number) => {
      const { checkedAt, retryAt } = store.getSnapshot()
      if (navigator.onLine && !browsing.current && checkDue(Date.now(), checkedAt, interval, retryAt)) check()
    }
    const wake = () => run(UPDATE_WAKE_COOLDOWN_MS)
    const visible = () => { if (document.visibilityState === 'visible') wake() }
    run(UPDATE_CHECK_INTERVAL_MS)
    const timer = window.setInterval(() => run(UPDATE_CHECK_INTERVAL_MS), 60_000)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [onlinePlugins, activeReview, store, check])

  return <PluginUpdateContext.Provider value={{ ...result, store, snapshot, browse, reviewInstall: setReview, check }}>
    {children}
    {activeReview &&
      <CatalogInstallDialog item={activeReview} states={states ?? []} onClose={() => setReview(null)}
        onInstalled={setStates} refresh={check} />}
  </PluginUpdateContext.Provider>
}

export function PluginUpdateCount() {
  const { updates } = usePluginUpdates()
  return updates.size > 0
    ? <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-brand-500/15 px-1.5 py-0.5 text-xs font-semibold text-brand-400" aria-label={`${updates.size} 个插件可更新`}>{updates.size}</span>
    : null
}
