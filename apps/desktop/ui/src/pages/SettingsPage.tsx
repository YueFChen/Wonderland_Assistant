import { useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  LogLevel,
  LogSettings,
  ThemeMode,
  UserDataState,
} from '@wonderland/core-bindings'
import {
  Check,
  FolderOpen,
  HardDrive,
  ImagePlus,
  Monitor,
  Moon,
  Palette,
  Sun,
  Trash2,
  type LucideIcon,
} from 'lucide-react'

import { loggingApi } from '../logging/api'
import { useTheme, type ResolvedTheme } from '../theme/ThemeProvider'
import { userDataApi } from '../user-data/api'
import { setStartupMemoryEnabled, startupMemoryEnabled } from '../startupMemory'
import { readCloseBehavior, writeCloseBehavior, type CloseBehavior } from '../closeBehavior'
import { t, type MessageKey } from '../i18n'
import { CoreUpdateCard } from '../components/CoreUpdateCard'
import { NetworkProxyCard } from '../components/NetworkProxyCard'
import { WebAccessCard } from '../components/WebAccessCard'
import { ToggleSwitch } from '../components/ToggleSwitch'
import { InterfaceSettings } from '../shell/InterfaceSettings'
import { isWebClient } from '../core/transport'

/** Custom backgrounds adapt component colors while keeping the shared geometry and decoration. */
const MODES: { value: ThemeMode; labelKey: MessageKey; icon: LucideIcon }[] = [
  { value: 'system', labelKey: 'settings.theme.system', icon: Monitor },
  { value: 'light', labelKey: 'settings.theme.light', icon: Sun },
  { value: 'dark', labelKey: 'settings.theme.dark', icon: Moon },
  { value: 'custom', labelKey: 'settings.theme.custom', icon: Palette },
]

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp'
const FALLBACK_COLOR = '#1b1830'
/** Common solid background options. */
const PRESET_COLORS = ['#0b0b12', '#1b1830', '#2a2440', '#3b3358', '#f3f2fa', '#ffffff']

/** 日志级别；值与后端 `LogLevel` 的 snake_case 名字一致。 */
const LOG_LEVELS: { value: LogLevel; labelKey: MessageKey }[] = [
  { value: 'error', labelKey: 'settings.logLevel.error' },
  { value: 'warn', labelKey: 'settings.logLevel.warn' },
  { value: 'info', labelKey: 'settings.logLevel.info' },
  { value: 'debug', labelKey: 'settings.logLevel.debug' },
  { value: 'trace', labelKey: 'settings.logLevel.trace' },
]

/** 设置页：按应用、网络、外观和维护分组。 */
export function SettingsPage() {
  const [userData, setUserData] = useState<UserDataState | null>(null)
  const [userDataFailure, setUserDataFailure] = useState('')
  const [restartFailure, setRestartFailure] = useState('')

  useEffect(() => {
    let live = true
    void userDataApi.get().then((next) => {
      if (live) setUserData(next)
    }).catch((cause) => {
      if (live) setUserDataFailure(errorText(cause))
    })
    return () => { live = false }
  }, [])

  const needsRestart = Boolean(userData?.pending_path)
  const restart = async () => {
    setRestartFailure('')
    try {
      await userDataApi.restart()
    } catch (cause) {
      setRestartFailure(errorText(cause))
    }
  }

  return (
    <section className="w-full">
      <div className="min-w-0 space-y-8">
        <SettingsGroup id="settings-app" title={t('settings.section.app')}>
          <div className="glass-card divide-y divide-glass-line overflow-hidden rounded-card">
            <StartupMemoryCard />
            <CloseBehaviorCard />
            <CoreUpdateCard compact />
          </div>
        </SettingsGroup>

        {!isWebClient && <SettingsGroup id="settings-interfaces" title="界面管理">
          <InterfaceSettings />
        </SettingsGroup>}

        <SettingsGroup id="settings-network" title={t('settings.section.network')}>
          <NetworkProxyCard />
          <WebAccessCard />
        </SettingsGroup>

        <SettingsGroup id="settings-appearance" title={t('settings.section.appearance')}>
          <AppearanceCard />
        </SettingsGroup>

        <SettingsGroup id="settings-maintenance" title={t('settings.section.maintenance')}>
          <div className="settings-layout">
            <div className="settings-card-grid">
              <UserDataCard state={userData} setState={setUserData} loadFailure={userDataFailure} />
              <LoggingCard />
            </div>
          </div>
          {needsRestart && (
            <div role="status" className="glass-card mt-4 rounded-card border border-brand-400/60 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-ink">{t('settings.restart.title')}</p>
                </div>
                <button type="button" onClick={() => void restart()} className="app-button app-button-primary">
                  {t('settings.restart.now')}
                </button>
              </div>
              {restartFailure && <p role="alert" className="mt-2 text-sm text-[var(--app-danger)]">{restartFailure}</p>}
            </div>
          )}
        </SettingsGroup>
      </div>
    </section>
  )
}

function SettingsGroup({ id, title, children }: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="min-w-0">
      <div className="mb-3">
        <h2 id={`${id}-title`} className="app-background-copy app-section-title">{title}</h2>
      </div>
      {children}
    </section>
  )
}

function StartupMemoryCard() {
  const [enabled, setEnabled] = useState(startupMemoryEnabled)

  const changeEnabled = (next: boolean) => {
    setEnabled(next)
    setStartupMemoryEnabled(next)
  }

  return (
    <section className="flex items-center justify-between gap-4 px-4 py-4">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ink">{t('settings.startupMemory.title')}</h3>
      </div>
      <ToggleSwitch
        checked={enabled}
        label={t('settings.startupMemory.title')}
        onChange={changeEnabled}
      />
    </section>
  )
}

function CloseBehaviorCard() {
  const [behavior, setBehavior] = useState<CloseBehavior>(readCloseBehavior)
  const [failure, setFailure] = useState('')

  const changeBehavior = (next: CloseBehavior) => {
    setFailure('')
    try {
      writeCloseBehavior(next)
      setBehavior(next)
    } catch {
      setFailure(t('settings.closeBehavior.saveFailed'))
    }
  }

  return (
    <section className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">{t('settings.closeBehavior.title')}</h3>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-xs text-ink-muted">
          <span className="sr-only">{t('settings.closeBehavior.label')}</span>
          <select
            value={behavior}
            onChange={(event) => changeBehavior(event.target.value as CloseBehavior)}
            className="app-input"
          >
            <option value="ask">{t('settings.closeBehavior.ask')}</option>
            <option value="tray">{t('settings.closeBehavior.tray')}</option>
            <option value="exit">{t('settings.closeBehavior.exit')}</option>
          </select>
        </label>
      </div>
      {failure && <p role="alert" className="mt-3 text-sm text-[var(--app-danger)]">{failure}</p>}
    </section>
  )
}

/** 用户数据：内核统一管理目录，并在重启后的服务装载前完成整目录迁移。 */
function UserDataCard({ state, setState, loadFailure }: {
  state: UserDataState | null
  setState: (state: UserDataState) => void
  loadFailure: string
}) {
  const [customPath, setCustomPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [opening, setOpening] = useState(false)
  const [failure, setFailure] = useState('')

  useEffect(() => {
    if (state?.location === 'custom') setCustomPath(state.active_path)
  }, [state?.active_path, state?.location])

  const run = async (action: () => Promise<UserDataState>) => {
    setBusy(true)
    setFailure('')
    try {
      setState(await action())
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const chooseDirectory = async () => {
    setChoosing(true)
    setFailure('')
    try {
      const path = await userDataApi.chooseDirectory()
      if (path) setCustomPath(path)
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setChoosing(false)
    }
  }

  const openDirectory = async () => {
    setOpening(true)
    setFailure('')
    try {
      await userDataApi.revealDirectory()
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setOpening(false)
    }
  }

  return (
    <section className="glass-card rounded-card p-6">
      <SectionHead title={t('settings.userData.title')} />

      {!state ? (
        <p className="mt-4 text-sm text-ink-faint">{loadFailure || t('settings.userData.loading')}</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex items-start gap-3 rounded-lg border border-glass-line bg-glass-subtle p-3">
            <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-ink-faint">
                {t('settings.userData.current')} · {' '}
                {state.location === 'default'
                  ? t('settings.userData.defaultBadge')
                  : t('settings.userData.customBadge')}
              </p>
              <p className="mt-1 break-all font-mono text-xs text-ink">{state.active_path}</p>
            </div>
            <button type="button" disabled={opening} onClick={() => void openDirectory()} className="app-button shrink-0" aria-label={t('settings.userData.revealLabel')} title={t('settings.userData.revealLabel')}>
              <FolderOpen className="h-4 w-4" aria-hidden />
              {t('settings.userData.reveal')}
            </button>
          </div>

          {state.pending_path ? (
            <div className="rounded-lg border border-brand-400/60 bg-glass px-3 py-2.5">
              <p className="text-xs text-[var(--app-accent-ink)]">
                {t('settings.userData.pending')}
              </p>
              <p className="mt-1 break-all font-mono text-xs text-ink">{state.pending_path}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(userDataApi.cancelMigration)}
                  className="app-button"
                >
                  {t('settings.userData.cancelPending')}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="text-xs text-ink-muted">
                <label htmlFor="user-data-custom-path">{t('settings.userData.customPath')}</label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="user-data-custom-path"
                    type="text"
                    value={customPath}
                    disabled={busy || choosing}
                    placeholder={t('settings.userData.customPlaceholder')}
                    onChange={(event) => setCustomPath(event.target.value)}
                    className="app-input min-w-0 flex-1 font-mono"
                  />
                  <button
                    type="button"
                    disabled={busy || choosing}
                    onClick={() => void chooseDirectory()}
                    className="app-button flex shrink-0 items-center"
                  >
                    <FolderOpen className="h-4 w-4" aria-hidden />
                    {t('settings.userData.browse')}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || customPath.trim() === '' || customPath.trim() === state.active_path}
                  onClick={() => void run(() => userDataApi.migrateCustom(customPath.trim()))}
                  className="app-button app-button-primary"
                >
                  {t('settings.userData.useCustom')}
                </button>
                <button
                  type="button"
                  disabled={busy || state.location === 'default'}
                  onClick={() => void run(userDataApi.migrateDefault)}
                  className="app-button"
                >
                  {t('settings.userData.useDefault')}
                </button>
              </div>
              {(state.location !== 'default' || (customPath.trim() !== '' && customPath.trim() !== state.active_path)) && <p className="text-xs leading-relaxed text-ink-muted">
                {t('settings.userData.requirements')}
              </p>}
            </div>
          )}

          {state.last_migration_error && (
            <p role="alert" className="text-sm text-[var(--app-danger)]">
              {t('settings.userData.lastFailure', { error: state.last_migration_error })}
            </p>
          )}
          {state.last_migration_path && !state.pending_path && !state.last_migration_error && (
            <p role="status" className="text-xs text-ink-muted">{t('settings.userData.lastSuccess')}</p>
          )}
          {state.last_migration_warning && (
            <p role="status" className="rounded-lg border border-brand-400/40 bg-glass px-3 py-2 text-xs text-ink-muted">
              {t('settings.userData.cleanupWarning', { path: state.last_migration_source ?? state.active_path })}
              <span className="mt-1 block">{state.last_migration_warning}</span>
            </p>
          )}
        </div>
      )}

      {failure && (
        <p role="alert" className="mt-4 text-sm text-[var(--app-danger)]">
          {failure}
        </p>
      )}
    </section>
  )
}

/** 外观：主题档位 + 自定义背景。 */
function AppearanceCard() {
  const { settings, backgroundUrl, thumbnails, ensureThumbnail, setTheme, effectsEnabled, setEffectsEnabled, provider, restoreBuiltIn } = useTheme()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')

  const savedImageId =
    settings.background?.kind === 'image' ? settings.background.id : null
  const customThumb = savedImageId
    ? (thumbnails.get(savedImageId) ?? backgroundUrl)
    : null

  useEffect(() => {
    if (savedImageId) ensureThumbnail(savedImageId)
  }, [savedImageId, ensureThumbnail])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailure('')
    try {
      await action()
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glass-card rounded-card p-6">
      <SectionHead title={t('settings.appearance.title')} />
      {provider && <div className="theme-rescue mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 break-words">
          <strong>{provider.preset.name}</strong>
          <p>由 {provider.name} 提供。选择内置主题将退出接管。</p>
        </div>
        <button type="button" onClick={restoreBuiltIn}>恢复内置主题</button>
      </div>}

      <div
        role="radiogroup"
        aria-label={t('settings.theme.aria')}
        aria-busy={busy}
        className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4"
      >
        {MODES.map((mode) => (
          <ThemeTile
            key={mode.value}
            icon={mode.icon}
            label={t(mode.labelKey)}
            active={!provider && settings.mode === mode.value}
            disabled={busy}
            onSelect={() => void run(() => setTheme({ ...settings, mode: mode.value }))}
          >
            <ThemePreview
              variant={mode.value}
              image={mode.value === 'custom' ? customThumb : null}
            />
          </ThemeTile>
        ))}
      </div>

      {!provider && settings.mode === 'custom' && (
        <div className="mt-5">
          <BackgroundPicker />
        </div>
      )}

      <div className="mt-6 flex min-h-10 items-center justify-between gap-4 border-t border-glass-line pt-4">
        <span className="text-sm text-ink">{t('settings.appearance.effects')}</span>
        <ToggleSwitch label={t('settings.appearance.effects')} checked={effectsEnabled} onChange={setEffectsEnabled} />
      </div>

      {failure && (
        <p role="alert" className="mt-4 text-sm text-[var(--app-danger)]">
          {failure}
        </p>
      )}
    </section>
  )
}

/** 档位卡片：预览与名称共同表达选项，不重复附加说明。 */
function ThemeTile({
  icon: Icon,
  label,
  active,
  disabled,
  onSelect,
  children,
}: {
  icon: LucideIcon
  label: string
  active: boolean
  disabled: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      className={`overflow-hidden rounded-xl border text-left transition disabled:cursor-default disabled:opacity-60 ${
        active
          ? 'border-brand-400 bg-glass ring-1 ring-brand-400'
          : 'border-glass-line hover:bg-glass-subtle'
      }`}
    >
      <span className="block h-20 w-full border-b border-glass-line">{children}</span>
      <span className="flex items-center gap-2.5 px-3 py-2.5">
        <Icon className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{label}</span>
        </span>
        {active ? <Check className="h-4 w-4 shrink-0 text-brand-400" aria-hidden /> : null}
      </span>
    </button>
  )
}

/** Render a theme preview using fixed colors. */
function ThemePreview({ variant, image }: { variant: ThemeMode; image: string | null }) {
  if (variant === 'custom') {
    return image ? (
      <span className="block h-full w-full">
        <img src={image} alt="" className="h-full w-full object-cover" />
      </span>
    ) : (
      <span className="flex h-full w-full items-center justify-center bg-glass-subtle">
        <ImagePlus className="h-5 w-5 text-ink-faint" aria-hidden />
      </span>
    )
  }

  const background: Record<ResolvedTheme | 'system', string> = {
    light: 'linear-gradient(135deg, #ffffff, #e8e8f3)',
    dark: 'linear-gradient(135deg, #212b47, #121a2d)',
    system: 'linear-gradient(115deg, #f7f6fc 0 50%, #181f36 50% 100%)',
  }
  const panel = 'rgb(128 128 145 / 0.22)'
  const line = 'rgb(128 128 145 / 0.45)'

  return (
    <span className="relative block h-full w-full" style={{ backgroundImage: background[variant] }}>
      <span
        className="absolute inset-x-2.5 top-2.5 bottom-2.5 rounded-md"
        style={{ backgroundColor: panel }}
      />
      <span
        className="absolute top-4 left-4 h-1.5 w-10 rounded-full"
        style={{ backgroundColor: line }}
      />
      <span
        className="absolute top-6.5 left-4 h-1.5 w-16 rounded-full"
        style={{ backgroundColor: panel }}
      />
    </span>
  )
}

/** 自定义背景：图片库与纯色两条路径。 */
function BackgroundPicker() {
  const {
    settings,
    setTheme,
    backgrounds,
    thumbnails,
    ensureThumbnail,
    addBackground,
    selectBackground,
    removeBackground,
  } = useTheme()
  const [tab, setTab] = useState<'image' | 'color'>(
    settings.background?.kind === 'color' ? 'color' : 'image',
  )
  const [busy, setBusy] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [pendingDelete, setPendingDelete] = useState('')
  const [failure, setFailure] = useState('')
  const [opacity, setOpacity] = useState(settings.background_opacity)
  const opacityRef = useRef(settings.background_opacity)
  const savingOpacity = useRef(false)

  useEffect(() => {
    opacityRef.current = settings.background_opacity
    setOpacity(settings.background_opacity)
  }, [settings.background_opacity])

  useEffect(() => {
    for (const asset of backgrounds) ensureThumbnail(asset.id)
  }, [backgrounds, ensureThumbnail])

  const selectedId = settings.background?.kind === 'image' ? settings.background.id : null
  const color = settings.background?.kind === 'color' ? settings.background.hex : FALLBACK_COLOR

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key)
    setFailure('')
    try {
      await action()
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setBusy('')
    }
  }

  const importFile = (file: File) => void run('add', () => addBackground(file))
  const previewOpacity = (next: number) => {
    opacityRef.current = next
    setOpacity(next)
    document.documentElement.style.setProperty('--app-background-opacity', String(next / 100))
  }
  const saveOpacity = async () => {
    const next = opacityRef.current
    if (savingOpacity.current || busy !== '' || next === settings.background_opacity) return
    savingOpacity.current = true
    setBusy('opacity')
    setFailure('')
    try {
      await setTheme({ ...settings, mode: 'custom', background_opacity: next })
    } catch (cause) {
      previewOpacity(settings.background_opacity)
      setFailure(errorText(cause))
    } finally {
      savingOpacity.current = false
      setBusy('')
    }
  }

  return (
    <div className="rounded-card border border-glass-line bg-glass-subtle p-4">
      <div className="flex flex-wrap items-center gap-2">
        <TabButton
          label={t('settings.background.imageTab')}
          active={tab === 'image'}
          onClick={() => setTab('image')}
        />
        <TabButton
          label={t('settings.background.colorTab')}
          active={tab === 'color'}
          onClick={() => setTab('color')}
        />
      </div>

      {tab === 'image' ? (
        <div className="mt-4 space-y-4">
          <label
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(false)
              const file = event.dataTransfer.files?.[0]
              if (file) importFile(file)
            }}
            className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm transition ${
              dragOver ? 'border-brand-400 bg-glass' : 'border-glass-line hover:bg-glass'
            } ${busy === 'add' ? 'cursor-default opacity-60' : ''}`}
          >
            <input
              type="file"
              accept={IMAGE_ACCEPT}
              className="hidden"
              disabled={busy === 'add'}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) importFile(file)
              }}
            />
            <ImagePlus className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
            <span className="text-ink-muted">
              {busy === 'add'
                ? t('settings.background.importing')
                : dragOver
                  ? t('settings.background.dropToImport')
                  : t('settings.background.chooseOrDrop')}
            </span>
          </label>

          {backgrounds.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {backgrounds.map((asset) => {
                const active = asset.id === selectedId
                const url = thumbnails.get(asset.id)
                return (
                  <li
                    key={asset.id}
                    className={`group overflow-hidden rounded-lg border transition ${
                      active ? 'border-brand-400' : 'border-glass-line hover:border-glass-line-strong'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={busy !== ''}
                      onClick={() => void run(asset.id, () => selectBackground(asset.id))}
                      title={asset.name}
                      className="relative block w-full"
                    >
                      <span className="block aspect-video w-full bg-glass">
                        {url ? (
                          <img src={url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <span className="block h-full w-full animate-pulse bg-glass-hover" />
                        )}
                      </span>
                      {active ? (
                        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md bg-[var(--app-accent)] px-2 py-0.5 text-xs text-[var(--app-primary-ink)]">
                          <Check className="h-3 w-3" aria-hidden />
                          {t('common.current')}
                        </span>
                      ) : null}
                    </button>
                    <div className="flex items-center gap-2 px-2.5 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs text-ink" title={asset.name}>
                          {asset.name}
                        </span>
                        <span className="block text-xs text-ink-faint">
                          {formatBytes(asset.size)}
                        </span>
                      </span>
                      {pendingDelete === asset.id ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busy !== ''}
                            className="app-button app-button-danger"
                            onClick={() =>
                              void run(asset.id, async () => {
                                await removeBackground(asset.id)
                                setPendingDelete('')
                              })
                            }
                          >
                            {t('common.delete')}
                          </button>
                          <button
                            type="button"
                            className="app-button app-button-quiet"
                            onClick={() => setPendingDelete('')}
                          >
                            {t('common.cancel')}
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-label={t('settings.background.removeAria', { name: asset.name })}
                          className="app-icon-button shrink-0"
                          onClick={() => setPendingDelete(asset.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="color"
            value={color}
            aria-label={t('settings.background.colorAria')}
            className="h-9 w-14 cursor-pointer rounded-lg border border-glass-line bg-transparent"
            onChange={(event) =>
              void run('color', () =>
                setTheme({
                  mode: 'custom',
                  background: { kind: 'color', hex: event.target.value },
                  background_opacity: settings.background_opacity,
                }),
              )
            }
          />
          <span className="font-mono text-xs text-ink-muted">{color}</span>
          <span className="flex items-center gap-1.5">
            {PRESET_COLORS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={t('settings.background.usePreset', { color: preset })}
                title={preset}
                className={`h-8 w-8 rounded-md border transition ${
                  preset.toLowerCase() === color.toLowerCase()
                    ? 'border-brand-400 ring-1 ring-brand-400'
                    : 'border-glass-line-strong'
                }`}
                style={{ backgroundColor: preset }}
                onClick={() =>
                  void run('color', () =>
                    setTheme({
                      mode: 'custom',
                      background: { kind: 'color', hex: preset },
                      background_opacity: settings.background_opacity,
                    }),
                  )
                }
              />
            ))}
          </span>
        </div>
      )}

      <div className="mt-4 rounded-lg border border-glass-line bg-glass-subtle px-3 py-3">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="custom-background-opacity" className="text-xs font-medium text-ink-muted">
            {t('settings.background.opacity')}
          </label>
          <output htmlFor="custom-background-opacity" className="min-w-10 text-right font-mono text-xs text-ink-faint">
            {opacity}%
          </output>
        </div>
        <input
          id="custom-background-opacity"
          type="range"
          min={0}
          max={100}
          step={1}
          value={opacity}
          disabled={busy !== ''}
          aria-label={t('settings.background.opacity')}
          className="mt-3 w-full accent-brand-600 disabled:opacity-50"
          onChange={(event) => previewOpacity(Number(event.target.value))}
          onPointerUp={() => void saveOpacity()}
          onKeyUp={() => void saveOpacity()}
          onBlur={() => void saveOpacity()}
        />
      </div>

      {failure && (
        <p role="alert" className="mt-4 text-sm text-[var(--app-danger)]">
          {failure}
        </p>
      )}
    </div>
  )
}

function TabButton({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="app-button"
    >
      {label}
    </button>
  )
}

/** 日志：级别下拉 + 打开日志目录。 */
function LoggingCard() {
  const [settings, setSettings] = useState<LogSettings | null>(null)
  const [directory, setDirectory] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')

  useEffect(() => {
    let live = true
    void loggingApi
      .get()
      .then((next) => {
        if (live) setSettings(next)
      })
      .catch((cause) => {
        if (live) setFailure(errorText(cause))
      })
    void loggingApi.dir().then((path) => {
      if (live) setDirectory(path)
    }).catch((cause) => {
      if (live) setFailure(errorText(cause))
    })
    return () => {
      live = false
    }
  }, [])

  const changeLevel = async (level: LogLevel) => {
    setBusy(true)
    setFailure('')
    try {
      setSettings(await loggingApi.setLevel(level))
    } catch (cause) {
      setFailure(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const reveal = async () => {
    setFailure('')
    try {
      await loggingApi.revealDir()
    } catch (cause) {
      setFailure(errorText(cause))
    }
  }

  return (
    <section className="glass-card rounded-card p-6">
      <SectionHead title={t('settings.logging.title')} />

      {!settings ? (
        <p className="mt-4 text-sm text-ink-faint">{t('settings.logging.loading')}</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              {t('settings.logging.level')}
              <select
                value={settings.level}
                disabled={busy}
                onChange={(event) => void changeLevel(event.target.value as LogLevel)}
                className="app-input"
              >
                {LOG_LEVELS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {t(item.labelKey)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void reveal()}
              className="app-button ml-auto"
            >
              {t('settings.logging.reveal')}
            </button>
          </div>
          {directory && (
            <div className="rounded-lg border border-glass-line bg-glass-subtle p-3">
              <p className="text-xs text-ink-faint">{t('settings.logging.directory')}</p>
              <p className="mt-1 break-all font-mono text-xs text-ink">{directory}</p>
            </div>
          )}
        </div>
      )}

      {failure && (
        <p role="alert" className="mt-4 text-sm text-[var(--app-danger)]">
          {failure}
        </p>
      )}
    </section>
  )
}

function SectionHead({ title }: { title: string }) {
  return (
    <div className="max-w-2xl">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** IPC 失败可能是后端的 `ErrorPayload`（对象）或前端抛出的 `Error`。 */
function errorText(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null && 'message' in cause) {
    return String((cause as { message: unknown }).message)
  }
  return cause instanceof Error ? cause.message : String(cause)
}
