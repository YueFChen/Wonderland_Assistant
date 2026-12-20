import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogButton } from '@wonderland/ui'
import { Download, KeyRound, PackageSearch, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
import { pluginApi, type PluginCatalogSnapshot } from '../plugins/api'
import { canInstallCatalogItem } from '../plugins/distributionCatalogState'
import { usePluginUpdates } from './PluginUpdateProvider'
import { catalogFailure, PluginReleaseNotes } from './CatalogInstallDialog'
import { installedUpdates, publisherChange } from '../plugins/pluginUpdates'
import { releaseNotesPreview } from '../core/releaseNotes'
import type { PluginRuntimeState } from '@wonderland/plugin-protocol'
import { t, type MessageKey } from '../i18n'
import { createRequestId } from '@wonderland/plugin-ui-sdk'
import { catalogErrorMessageKey } from '../plugins/catalogErrors'
import { catalogAction, catalogActionLabels } from '../plugins/catalogActions'
import { pluginManagement } from '../plugins/managementState'
import { PluginManagementActivity, usePluginManagement } from '../plugins/management'
import './pluginInstall.css'

export function OnlinePluginCatalog({ onInstalled, updatesOnly = false, onFilter }: { onInstalled: (states: PluginRuntimeState[]) => void; updatesOnly?: boolean; onFilter?: (updates: boolean) => void }) {
  const { store, snapshot, updates, batch, browse, reviewInstall, check } = usePluginUpdates()
  const { catalog, settings, loading, saving, errorCode, retryAt, installedOnly } = snapshot
  const [reading, setBusy] = useState('')
  const operation = usePluginManagement()
  const busy = reading || operation?.id || ''
  const [failure, setFailure] = useState('')
  const [query, setQuery] = useState('')
  const [sourceInput, setSourceInput] = useState('')
  const [accessCodeInput, setAccessCodeInput] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [batchReview, setBatchReview] = useState<PluginCatalogSnapshot['plugins'] | null>(null)
  const [batchResults, setBatchResults] = useState<{ id: string; status: string; error?: string }[] | null>(null)
  const [now, setNow] = useState(Date.now)
  const retrySeconds = Math.max(0, Math.ceil((retryAt - now) / 1000))
  const credentialState = catalog?.credentialState ?? settings?.credentialState
  const disabled = loading || busy !== '' || saving
  const refresh = () => { if (disabled || retrySeconds > 0) return; setFailure(''); check() }

  useEffect(() => browse(updatesOnly), [browse, updatesOnly])
  useEffect(() => {
    setBatchReview(null)
    setFailure('')
  }, [catalog])
  useEffect(() => { setSourceInput(settings?.sourceUrl ?? ''); setAccessCodeInput('') }, [settings?.sourceUrl])
  useEffect(() => { setNow(Date.now()) }, [retryAt])
  useEffect(() => {
    if (retryAt <= Date.now()) return
    const timer = window.setInterval(() => { setNow(Date.now()); if (Date.now() >= retryAt) window.clearInterval(timer) }, 1000)
    return () => window.clearInterval(timer)
  }, [retryAt])

  const visiblePlugins = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    const entries = updatesOnly ? [...updates.values()] : installedOnly ? [] : catalog?.plugins ?? []
    return entries.filter(item => (normalized === '' || [item.registration.name, item.registration.id, item.registration.description, item.registration.author].some(value => value.toLocaleLowerCase().includes(normalized))))
  }, [catalog, query, updatesOnly, updates, installedOnly])
  const reviewUpdates = async () => {
    if (disabled || !catalog || !batch.length) return
    const snapshot = catalog
    setBusy('batch-review'); setFailure('')
    try {
      const previous = await pluginApi.states()
      if (store.getSnapshot().catalog !== snapshot) return
      const current = installedUpdates(snapshot, previous).batch
      if (current.length) setBatchReview(current)
      else { check(); setFailure('已安装插件已变化，请重新检查更新。') }
    } catch (cause) { setFailure(catalogFailure(cause)) }
    finally { setBusy('') }
  }

  const installUpdates = async () => {
    if (!batchReview?.length || disabled || batchReview.some(item => !batch.includes(item))) return
    const items = batchReview
    const job = pluginManagement.begin({ id: createRequestId(), label: '批量更新插件', kind: 'catalog', batch: true, totalItems: items.length, position: 0 })
    if (!job) return
    setBatchReview(null); setFailure('')
    const results: { id: string; status: string; error?: string }[] = []
    try {
      for (let index = 0; index < items.length; index++) {
        const item = items[index], entry = item.entry!
        if (job.cancelled()) { results.push({id:entry.id,status:'已取消'}); continue }
        const operationId = createRequestId()
        job.update({ id: operationId, label: `更新 ${item.registration.name}`, phase: 'checking', position: index + 1, downloadedBytes: 0, totalBytes: 0, cancellable: true })
        try { onInstalled(await pluginApi.installCatalog(entry.id, entry.version, entry.sha256, false, 'update', operationId, entry.sourceUrl)); results.push({id:entry.id,status:'更新成功'}) }
        catch (cause) { results.push({id:entry.id,status:typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'CANCELLED' ? '已取消' : '更新失败',error:catalogFailure(cause)}) }
      }
    } finally { job.finish(); setBatchResults(results); check() }
  }
  const notices = [...new Set([
    catalog && catalog.status !== 'ready' ? t(catalogStatusKeys[catalog.status]) : '',
    credentialState && !['none', 'valid', 'unchecked'].includes(credentialState) ? t(`settings.plugins.distribution.credential.${credentialState}`) : '',
    catalog?.stale ? t('settings.plugins.catalog.cached', { time: formatTime(catalog.fetchedAt) }) : '',
    retrySeconds > 0 ? t('settings.plugins.distribution.retryAfter', { seconds: retrySeconds }) : '',
    settings?.warning ?? '',
  ].filter(Boolean))]

  return <>
    <section className="glass-card rounded-2xl border border-glass-line p-4 sm:p-5">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5"><PackageSearch className="h-4 w-4 text-brand-400" aria-hidden /><h2 className="text-sm font-semibold text-ink">{t('settings.plugins.catalog.title')}</h2>{credentialState === 'valid' && <span className="text-xs text-ink-muted">{t('settings.plugins.catalog.authorized')}</span>}</div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => { setFailure(''); setSettingsOpen(true) }} className="app-button app-button-quiet inline-flex items-center"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />{t('settings.plugins.catalog.settings')}</button>
          <button type="button" disabled={disabled || retrySeconds > 0} onClick={refresh} className="app-button app-button-quiet inline-flex items-center"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />{t(loading ? 'settings.plugins.catalog.refreshing' : 'settings.plugins.catalog.refresh')}</button>
        </div>
      </header>
      <PluginManagementActivity />
      {onFilter && <div className="mb-3 flex flex-wrap items-center gap-2"><div role="group" aria-label="目录筛选" className="flex gap-1"><button type="button" className="app-button" aria-pressed={!updatesOnly} onClick={() => onFilter(false)}>全部</button><button type="button" className="app-button" aria-pressed={updatesOnly} onClick={() => onFilter(true)}>可更新 · {updates.size}</button></div>{batch.length > 0 && <button type="button" disabled={disabled} className="app-button ml-auto" onClick={() => void reviewUpdates()}>更新全部{updates.size !== batch.length ? `（${batch.length}）` : ''}</button>}</div>}
      {updates.size > batch.length && <p className="app-dialog-notice mb-3">{updates.size - batch.length} 个插件的发布者公钥已变更，请逐一核对并更新。</p>}
      {notices.length > 0 && <div role="status" aria-live="polite" className="mb-4 space-y-1 text-xs leading-relaxed text-ink-muted">{notices.map(message => <p key={message}>{message}</p>)}</div>}
      {errorCode && <p role="alert" className="app-dialog-notice mb-3" data-tone="danger">{failureForCode(errorCode)}</p>}
      {failure && !settingsOpen && <p role="alert" className="app-dialog-notice mb-3" data-tone="danger">{failure}</p>}
      {catalog && catalog.plugins.length > 0 && (
        <label className="app-search-field mb-2.5 flex items-center gap-2 rounded-lg border border-glass-line bg-glass-subtle px-3 py-1.5 text-ink-faint">
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.plugins.catalog.search')}
            className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-faint"
          />
        </label>
      )}

      {(!catalog || (!updatesOnly && installedOnly)) && loading ? (
        <p role="status" className="py-10 text-center text-sm text-ink-faint">{t('settings.plugins.catalog.loading')}</p>
      ) : !catalog || catalog.status === 'unconfigured' ? null : updatesOnly && !updates.size ? (
        <p className="py-6 text-center text-sm text-ink-muted">{catalog.stale || catalog.status !== 'ready' ? '检查未完成，请稍后重试' : '暂无可安装的插件更新'}</p>
      ) : catalog.plugins.length === 0 ? (
        <p className="rounded-xl border border-dashed border-glass-line px-3 py-4 text-center text-xs text-ink-faint">{t('settings.plugins.catalog.empty')}</p>
      ) : visiblePlugins.length > 0 ? (
        <ul className="grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {visiblePlugins.map((item) => {
            const { registration, entry } = item
            const action = catalogAction(item)
            return (
              <li key={registration.id} className="flex min-h-44 min-w-0 flex-col justify-between rounded-xl border border-glass-line bg-glass-subtle p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 break-words text-xs font-semibold text-ink">{registration.name}</h3>
                    {registration.visibility === 'restricted' && <span className="rounded-md border border-glass-line px-2 py-0.5 text-xs text-ink-faint">{t('settings.plugins.catalog.restricted')}</span>}
                    {entry
                      ? <span className="rounded-md border border-glass-line px-2 py-0.5 text-xs text-ink-faint">v{entry.version}</span>
                      : <span className="rounded-md border border-glass-line px-2 py-0.5 text-xs text-ink-faint">{t('settings.plugins.catalog.updateUnavailable')}</span>}
                    {entry && !item.compatible && <span className="rounded-md border border-[var(--app-danger-line)] px-2 py-0.5 text-xs text-[var(--app-danger)]">{t('settings.plugins.catalog.incompatible')}</span>}
                  </div>
                  <p className="mt-0.5 break-all text-xs text-ink-faint">{registration.id} · {t('settings.plugins.catalog.author', { author: registration.author })}</p>
                  <p className="mt-1.5 line-clamp-2 text-xs leading-4 text-ink-muted">{registration.description}</p>
                  {item.installedVersion && (
                    <p className="mt-1.5 text-xs text-ink-faint">{t('settings.plugins.catalog.installedVersion', { version: item.installedVersion })}</p>
                  )}
                  {entry && item.installedVersion && <p className="mt-1.5 line-clamp-2 text-xs leading-4 text-ink-muted">更新说明 · {releaseNotesPreview(entry.releaseNotes, 120) || '暂无更新说明'}</p>}
                  {publisherChange(item) && <p className="mt-1 text-xs text-[var(--app-danger)]">发布者公钥已变更，需单独确认</p>}
                  {entry && entry.dependencies.length > 0 && <p className="mt-1 text-xs text-ink-faint">{t('settings.plugins.catalog.dependencies', { count: entry.dependencies.length })}</p>}
                  {item.error && <p className="mt-1 text-xs text-[var(--app-danger)]">{failureForCode(item.error.code)}</p>}
                  {item.stale && <p className="mt-1 text-xs text-ink-faint">{t('settings.plugins.catalog.offlineOnly')}</p>}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-glass-line pt-2">
                  <span className="text-xs text-ink-faint">{entry ? `${entry.platform.architecture} · ${formatBytes(entry.sizeBytes)}` : t('settings.plugins.catalog.updateUnavailable')}</span>
                  <button
                    type="button"
                    disabled={!canInstallCatalogItem(catalog, item) || busy !== '' || loading || saving}
                    onClick={() => void reviewInstall(item)}
                    className="app-button app-button-primary inline-flex items-center"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    {busy === registration.id
                      ? t('settings.plugins.catalog.installing')
                      : !entry
                        ? t('settings.plugins.catalog.updateUnavailable')
                        : item.installable
                            ? catalogActionLabels[action]
                            : catalog.stale || item.stale
                              ? t('settings.plugins.catalog.offlineOnly')
                              : item.installedVersion
                                ? t('settings.plugins.catalog.noUpdate')
                                : item.compatible
                                  ? t('settings.plugins.catalog.install')
                                  : t('settings.plugins.catalog.incompatible')}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-glass-line px-3 py-4 text-center text-xs text-ink-faint">{t('settings.plugins.catalog.noResults')}</p>
      )}
    </section>
    <Dialog open={settingsOpen} title={t('settings.plugins.catalog.settingsTitle')} size="md" closeLabel={t('common.close')} dismissible={!saving && !busy} onClose={() => { setSettingsOpen(false); setAccessCodeInput('') }} footer={<DialogButton disabled={saving || Boolean(busy)} data-dialog-autofocus onClick={() => { setSettingsOpen(false); setAccessCodeInput('') }}>{t('common.done')}</DialogButton>}>
      <form className="catalog-settings-form" onSubmit={event => {
        event.preventDefault()
        if (saving || busy || !settings || sourceInput.trim() === (settings.sourceUrl ?? '')) return
        setAccessCodeInput(''); setFailure(''); void store.configure({ sourceUrl: sourceInput.trim() })
      }}>
        <label htmlFor="plugin-distribution-source">{t('settings.plugins.distribution.source')}</label>
        <div className="catalog-settings-field"><input id="plugin-distribution-source" className="app-input" type="url" value={sourceInput} onChange={event => setSourceInput(event.target.value)} disabled={saving || Boolean(busy) || !settings} placeholder="https://plugins.example.com" autoComplete="off" spellCheck={false} /><DialogButton type="submit" disabled={saving || Boolean(busy) || !settings || sourceInput.trim() === (settings.sourceUrl ?? '')}>{t('common.save')}</DialogButton></div>
        {settings?.credentialConfigured && sourceInput.trim() !== (settings.sourceUrl ?? '') && <p className="text-xs text-ink-muted">{t('settings.plugins.distribution.sourceChange')}</p>}
      </form>
      <form className="catalog-settings-form" onSubmit={event => {
        event.preventDefault()
        if (saving || busy || !settings?.configured || !accessCodeInput.trim()) return
        const accessCode = accessCodeInput.trim(); setAccessCodeInput(''); setFailure(''); void store.configure({ accessCode })
      }}>
        <label htmlFor="plugin-distribution-code" className="flex items-center gap-2"><KeyRound className="h-3.5 w-3.5" aria-hidden />{t('settings.plugins.distribution.code')}</label>
        <div className="catalog-settings-field"><input id="plugin-distribution-code" className="app-input" type="password" value={accessCodeInput} onChange={event => setAccessCodeInput(event.target.value)} disabled={saving || Boolean(busy) || !settings?.configured} placeholder={t(settings?.credentialConfigured ? 'settings.plugins.distribution.replaceCode' : 'settings.plugins.distribution.optionalCode')} autoComplete="off" spellCheck={false} /><DialogButton type="submit" disabled={saving || Boolean(busy) || !settings?.configured || !accessCodeInput.trim()}>{t('common.save')}</DialogButton>{settings?.credentialConfigured && <DialogButton disabled={saving || Boolean(busy)} onClick={() => { setAccessCodeInput(''); setFailure(''); void store.configure({ clearAccessCode: true }) }}>{t('settings.plugins.distribution.clearCode')}</DialogButton>}</div>
        {settings?.expiresAt && <p className="text-xs text-ink-muted">{t('settings.plugins.distribution.expiresAt', { time: formatTime(settings.expiresAt) })}</p>}
      </form>
      {saving && <p className="mt-4 text-xs text-ink-muted" role="status">{t('settings.plugins.distribution.saving')}</p>}
      {errorCode && <p role="alert" className="app-dialog-notice mt-4" data-tone="danger">{failureForCode(errorCode)}</p>}
    </Dialog>
    <Dialog open={Boolean(batchReview)} title="批量更新插件" closeLabel="关闭确认窗口" size="md" onClose={() => setBatchReview(null)} footer={<>
      <DialogButton data-dialog-autofocus onClick={() => setBatchReview(null)}>取消</DialogButton>
      <DialogButton variant="primary" disabled={disabled || batchReview?.some(item => !batch.includes(item))} onClick={() => void installUpdates()}>更新 {batchReview?.length} 个插件</DialogButton>
    </>}>
      <ul className="space-y-3">{batchReview?.map(item => (
        <li key={item.registration.id}>
          <strong>{item.registration.name}</strong>
          <p className="text-sm text-ink-muted">{item.installedVersion} → {item.entry?.version}</p>
          <p className="break-all text-xs text-ink-muted">{item.entry?.sourceUrl}</p>
          <PluginReleaseNotes item={item} collapsible />
        </li>
      ))}</ul>
      <p className="app-dialog-notice mt-4">逐个更新并保留插件数据和启停状态，单项失败后继续其余项。</p>
      {batchReview?.some(item => !batch.includes(item)) && <p role="alert">已安装插件已变化，请取消后重新检查。</p>}
    </Dialog>
    <Dialog open={batchResults !== null} title="批量更新结果" closeLabel="关闭结果窗口" size="md" onClose={() => setBatchResults(null)} footer={<DialogButton onClick={() => setBatchResults(null)}>完成</DialogButton>}><ul className="space-y-3">{batchResults?.map(item => <li key={item.id}><strong>{item.id}</strong><span className="ml-3 text-sm">{item.status}</span>{item.error && <p className="mt-1 text-sm text-ink-muted">{item.error}</p>}</li>)}</ul></Dialog>
  </>
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const catalogStatusKeys: Record<Exclude<PluginCatalogSnapshot['status'], 'ready'>, MessageKey> = {
  unconfigured: 'settings.plugins.distribution.unconfigured',
  offline: 'settings.plugins.distribution.offline',
  rate_limited: 'settings.plugins.distribution.rateLimited',
  unavailable: 'settings.plugins.distribution.unavailable',
  invalid_response: 'settings.plugins.distribution.invalidResponse',
}

function formatTime(value: string | null): string {
  if (!value) return t('settings.plugins.distribution.unknownTime')
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? t('settings.plugins.distribution.unknownTime') : date.toLocaleString()
}

function failureForCode(code: string): string {
  const key = catalogErrorMessageKey(code), label = t(key)
  return key !== 'settings.plugins.distribution.operationFailed' && /^[A-Z_]{1,64}$/.test(code) ? `${label}（${code}）` : label
}
