import { lazy, Suspense, useState } from 'react'
import { Dialog, DialogButton } from '@wonderland/ui'
import { createRequestId } from '@wonderland/plugin-ui-sdk'
import type { PluginRuntimeState } from '@wonderland/plugin-protocol'
import { t } from '../i18n'
import { pluginApi } from '../plugins/api'
import { catalogAction, catalogInstallMode, catalogActionLabels } from '../plugins/catalogActions'
import { catalogErrorMessageKey } from '../plugins/catalogErrors'
import { publisherChange, sameCatalog, type CatalogItem } from '../plugins/pluginUpdates'
import { pluginManagement } from '../plugins/managementState'
import { PluginManagementActivity, usePluginManagement } from '../plugins/management'
import { useNotifications } from './Notifications'

const ReleaseNotes = lazy(() => import('./ReleaseNotes'))

export function catalogFailure(cause: unknown): string {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string' ? cause.code : ''
  const key = catalogErrorMessageKey(code)
  return key !== 'settings.plugins.distribution.operationFailed' ? `${t(key)}（${code}）` : t(key)
}

export function PluginReleaseNotes({ item, collapsible = false }: { item: CatalogItem; collapsible?: boolean }) {
  const body = item.entry?.releaseNotes?.trim()
  const [expanded, setExpanded] = useState(!collapsible)
  const content = body ? <Suspense fallback={<p className="whitespace-pre-wrap text-sm">{body}</p>}>
    <ReleaseNotes body={body} />
  </Suspense> : <p className="text-sm text-ink-muted">暂无更新说明</p>
  return collapsible
    ? <details className="app-dialog-details mt-2" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>更新说明</summary>{expanded && content}
      </details>
    : <section className="min-w-0"><h4 className="mb-2 text-sm font-medium">更新说明</h4>{content}</section>
}

export function CatalogInstallDialog({ item, states, onClose, onInstalled, refresh }: {
  item: CatalogItem
  states: PluginRuntimeState[]
  onClose: () => void
  onInstalled: (states: PluginRuntimeState[]) => void
  refresh: () => void
}) {
  const [approved, setApproved] = useState<string>()
  const busy = Boolean(usePluginManagement())
  const { notify } = useNotifications()
  const entry = item.entry!
  const action = catalogAction(item)
  const label = catalogActionLabels[action]
  const previous = states.find(state => state.manifest.id === entry.id)
  const change = publisherChange(item, previous)
  const identity = change && JSON.stringify(change)
  const sourceChange = Boolean(previous && !sameCatalog(previous, entry.sourceUrl))
  const stale = (previous?.manifest.version ?? null) !== item.installedVersion
    || Boolean(previous?.signature.expectedPublicKey && item.recordedPublisherKey && previous.signature.expectedPublicKey !== item.recordedPublisherKey)
  const blocked = busy || stale || Boolean(change && approved !== identity)
  const confirmInstall = async () => {
    if (blocked) return
    const operationId = createRequestId()
    const job = pluginManagement.begin({ id: operationId, label: `${label} ${item.registration.name}`, kind: 'catalog', phase: 'checking', cancellable: true })
    if (!job) return
    try {
      onInstalled(await pluginApi.installCatalog(entry.id, entry.version, entry.sha256, sourceChange, catalogInstallMode(item), operationId, entry.sourceUrl, change))
      notify(`${item.registration.name} 已${label}至 ${entry.version}`, { tone: 'success' })
    } catch (cause) {
      const cancelled = typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'CANCELLED'
      notify(catalogFailure(cause), { tone: cancelled ? 'info' : 'error', durationMs: 7000 })
    } finally {
      onClose()
      job.finish()
      refresh()
    }
  }

  return <Dialog open title={`${label}插件`} closeLabel={t('common.close')} size="md" dismissible={!busy} onClose={onClose} footer={<>
    <DialogButton disabled={busy} data-dialog-autofocus onClick={onClose}>{t('common.cancel')}</DialogButton>
    <DialogButton variant="primary" aria-busy={busy} disabled={blocked} onClick={() => void confirmInstall()}>
      {busy ? '正在安装…' : change ? `信任并${label}` : label}
    </DialogButton>
  </>}>
    <div className="space-y-4">
      <PluginManagementActivity />
      <div><h3 className="text-base font-semibold text-ink">{item.registration.name}</h3><p className="mt-1 text-xs text-ink-muted">{item.registration.author} · {item.registration.id}</p></div>
      <dl className="app-dialog-facts">
        <div><dt>{t('settings.plugins.batch.version')}</dt><dd>{previous ? previous.manifest.version + ' → ' : ''}{entry.version}</dd></div>
        <div><dt>{t('settings.plugins.catalog.reviewSource')}</dt><dd>{entry.sourceUrl}</dd></div>
      </dl>
      {change && <section className="app-dialog-notice space-y-3" data-tone="danger">
        <p className="font-semibold">发布者公钥已变更</p>
        <p>请向作者核对新公钥。新发布者的插件可以访问原有插件数据和密钥。安装成功后，Core 会记住新公钥。</p>
        <dl className="app-dialog-facts">
          <div><dt>原公钥</dt><dd className="break-all font-mono text-xs">{change.previousPublicKey}</dd></div>
          <div><dt>新公钥</dt><dd className="break-all font-mono text-xs">{change.newPublicKey}</dd></div>
        </dl>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-[var(--app-accent)]" disabled={busy || stale} checked={approved === identity} onChange={event => setApproved(event.target.checked ? identity : undefined)} />我已核对公钥，同意信任新发布者</label>
      </section>}
      {previous && (sourceChange || !change) && <p className="app-dialog-notice">{t(sourceChange ? 'settings.plugins.catalog.sourceReplacement' : 'settings.plugins.batch.replacement')}</p>}
      {action === 'rollback' && <p className="app-dialog-notice">回退只替换程序包，保留业务数据。请确认旧版插件能够读取当前数据。</p>}
      <PluginReleaseNotes item={item} />
      {entry.dependencies.length > 0 && <details className="app-dialog-details" open>
        <summary>{t('settings.plugins.catalog.dependencies', { count: entry.dependencies.length })}</summary>
        <ul className="space-y-2">{entry.dependencies.map(dependency => {
          const provider = states.find(state => state.manifest.id === dependency.pluginId)
          const status = !provider ? t('settings.plugins.catalog.dependencyMissing') : !provider.enabled ? t('settings.plugins.catalog.dependencyDisabled') : t('settings.plugins.catalog.dependencyInstalled', { version: provider.manifest.version })
          return <li key={dependency.pluginId}><span className="font-medium">{dependency.pluginId} {dependency.versionReq}</span><p>{dependency.optional ? t('settings.plugins.catalog.optionalDependency') + ' · ' : ''}{status}</p></li>
        })}</ul>
      </details>}
      <details className="app-dialog-details"><summary>{t('settings.plugins.catalog.reviewIdentity')}</summary>
        <dl className="app-dialog-facts">
          <div><dt>{t('settings.plugins.batch.publicKey')}</dt><dd className="break-all font-mono text-xs">{entry.signingPublicKey}</dd></div>
          {previous && <div><dt>{t('settings.plugins.batch.previousSource')}</dt><dd>{previous.installationSource?.origin ?? t('settings.plugins.source.unknown')}</dd></div>}
        </dl>
      </details>
      {stale && <p role="alert" className="app-dialog-notice" data-tone="danger">{t('settings.plugins.distribution.catalogChanged')}</p>}
    </div>
  </Dialog>
}
