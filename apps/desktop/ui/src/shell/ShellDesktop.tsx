import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { ShellState } from '@wonderland/plugin-ui-sdk'
import { useTheme } from '../theme/ThemeProvider'
import { useNotifications } from '../components/Notifications'
import { useCoreUpdate } from '../components/CoreUpdateProvider'
import { usePluginUpdates } from '../components/PluginUpdateProvider'
import { rememberLastWorkPage } from '../startupMemory'
import { pluginApi, usePlugins } from '../plugins/api'
import { pluginManagement } from '../plugins/managementState'
import { rememberOpenContribution, setActiveSidebarContribution, useWorkspaceLayout } from '../plugins/workspaceLayout'
import type { WorkspaceContribution } from '../plugins/contributions'
import { RawPluginSurface } from '../pages/PluginPage'
import { ActivitySurface } from './ActivitySurface'
import { TrustedDialog } from './InterfaceSettings'
import { useInterfaces } from './context'
import { available, getParams, parseViewport, validRoute, type Choice, type Viewport } from './policy'
import type { SurfaceExtension } from './surface'

type Confirmation = {
  id: string
  text: string
  accept: () => void
  cancel: () => void
}

export function ShellDesktop({ choice, items, openBuiltin, reset }: {
  choice: Choice
  items: WorkspaceContribution[]
  openBuiltin: (page: 'settings' | 'plugins' | 'workspace') => void
  reset: () => void
}) {
  const { manage, fail } = useInterfaces()!
  const { resolved, settings, setTheme, componentVariables } = useTheme()
  const { states, setStates } = usePlugins()
  const { homeNotifications } = useNotifications()
  const { version, hasUpdate, checkForUpdate, showUpdateDetails } = useCoreUpdate()
  const { updates, check } = usePluginUpdates()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const route = pathname === '/workspace' && new URLSearchParams(search).get('view') === 'plugins'
    ? '/workspace/plugins/install' : pathname
  const active = items.find(item => item.kind === 'activity' && item.href === route && available(item.state))
  const [ready, setReady] = useState(false)
  const [viewport, setViewport] = useState<{ route: string; rect: Viewport } | null>(null)
  const rect = active && viewport?.route === route ? viewport.rect : null
  const visible = rect ? active : undefined
  const { layout } = useWorkspaceLayout()
  const [mounted, setMounted] = useState<string[]>([])
  useEffect(() => {
    setMounted(previous => {
      const next = previous.filter(id => layout.openContributionIds.includes(id) &&
        items.some(item => item.id === id && available(item.state)))
      if (visible && !next.includes(visible.id)) next.push(visible.id)
      return previous.length === next.length && previous.every((value, i) => next[i] === value) ? previous : next
    })
  }, [visible, items, layout.openContributionIds])
  // Keep document order stable when switching tabs. Reordering an iframe reloads it.
  const surfaces = items.filter(item => item.kind === 'activity' && available(item.state) &&
    (mounted.includes(item.id) || item === visible)).sort((a, b) => a.id.localeCompare(b.id))
  const snapshot = useMemo<ShellState>(() => ({
    route, version, updateAvailable: hasUpdate, updateCount: updates.size, theme: resolved,
    plugins: (states ?? []).filter(s => s.installation === 'installed').map(s => ({
      id: s.manifest.id, name: s.manifest.name, version: s.manifest.version,
      enabled: s.enabled, status: s.runtime,
      activities: items.filter(item => item.pluginId === s.manifest.id && item.kind === 'activity')
        .map(item => ({ id: item.contributionId, title: item.title, path: item.href })),
    })),
    notifications: homeNotifications.map(({ id, title, message }) => ({ id, title, message })),
  }), [route, version, hasUpdate, updates.size, resolved, states, items, homeNotifications])

  const waiting = Boolean(ready && active && !rect)
  useEffect(() => {
    rememberLastWorkPage(route)
    if (active?.kind === 'activity') rememberOpenContribution(active.id)
  }, [route, active?.kind, active?.id])
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => {
      if (!document.hidden) fail(choice, '桌面未提供插件显示区域。')
    }, 8000)
    return () => window.clearInterval(timer)
  }, [waiting, route, choice, fail])

  const pending = useRef<Confirmation | null>(null)
  const [confirmation, show] = useState<Confirmation | null>(null)
  const confirm = (id: string, text: string) => new Promise<void>((resolve, reject) => {
    if (pending.current || document.querySelector('dialog[open]')) return reject(new Error('请先完成当前确认。'))
    const finish = (allow: boolean) => {
      if (pending.current !== request) return
      window.clearTimeout(timer)
      pending.current = null
      show(null)
      if (allow) resolve()
      else reject(new Error('已取消界面操作。'))
    }
    const request = { id, text, accept: () => finish(true), cancel: () => finish(false) }
    const timer = window.setTimeout(request.cancel, 30000)
    pending.current = request
    show(request)
  })
  useEffect(() => () => pending.current?.cancel(), [choice.token, states, route])

  const extension: SurfaceExtension = {
    kind: 'shell', snapshot,
    onReady: () => setReady(true),
    onFailure: reason => fail(choice, reason),
    cancel(id) { if (pending.current?.id === id) pending.current.cancel() },
    async request(method, input, requestId) {
      const p = getParams(input)
      if (method !== 'core.ui.shell.get' && method !== 'core.ui.shell.viewport' &&
        (document.hidden || document.querySelector('dialog[open]'))) throw new Error('请先返回桌面或完成当前确认。')
      switch (method) {
        case 'core.ui.shell.get': return snapshot
        case 'core.ui.shell.navigate':
          if (!validRoute(p.path, items)) break
          await navigate(p.path)
          return
        case 'core.ui.shell.viewport': {
          const next = parseViewport(p.rect)
          if (next && (next.x >= window.innerWidth || next.y >= window.innerHeight)) break
          setViewport(next ? { route, rect: next } : null)
          return
        }
        case 'core.ui.shell.window': {
          if (navigator.userActivation && !navigator.userActivation.isActive) break
          const handle = getCurrentWindow()
          if (p.action === 'drag') return handle.startDragging()
          if (p.action === 'minimize') return handle.minimize()
          if (p.action === 'maximize') return handle.toggleMaximize()
          if (p.action === 'close') return handle.close()
          break
        }
        case 'core.ui.shell.builtin':
          if (p.page === 'interfaces') return manage()
          if (p.page === 'settings' || p.page === 'plugins') return openBuiltin(p.page)
          if (p.page === 'updates') {
            if (hasUpdate) showUpdateDetails()
            else if (updates.size) openBuiltin('plugins')
            else await checkForUpdate(true)
            return
          }
          break
        case 'core.ui.shell.enable': {
          const target = states?.find(s => s.manifest.id === p.pluginId && s.installation === 'installed')
          if (!target || typeof p.enabled !== 'boolean') break
          if (p.enabled === target.enabled) return
          const { id, name, version } = target.manifest
          const label = (p.enabled ? '启用' : '停用') + '「' + name + '」'
          await confirm(requestId, label + '（' + id + ' · ' + version + '）？')
          const operation = pluginManagement.begin({ id, label, kind: 'management' })
          if (!operation) throw new Error('正在管理其他插件，请稍后重试。')
          try { setStates(await pluginApi.setEnabled(id, p.enabled)) } finally { operation.finish() }
          return
        }
        case 'core.ui.shell.theme': {
          const mode = p.mode
          if (mode !== 'system' && mode !== 'light' && mode !== 'dark') break
          const name = { system: '跟随系统', light: '浅色', dark: '深色' }[mode]
          await confirm(requestId, '切换到「' + name + '」并退出插件主题？')
          return setTheme({ ...settings, mode })
        }
        case 'core.ui.shell.check':
          check()
          await checkForUpdate(true)
          return
        case 'core.ui.shell.reset': return reset()
      }
      throw new Error('不支持此桌面操作或参数。')
    },
  }
  const openView = (id: string | null) => {
    if (id && items.some(item => item.id === id && item.kind === 'view' && available(item.state))) {
      setActiveSidebarContribution(id)
      openBuiltin('workspace')
    }
  }
  return <>
    <div className="custom-desktop">
      <RawPluginSurface contribution={choice.provider} active resolvedTheme={resolved}
        themeVariables={componentVariables} surface="activity" onOpenView={() => {}} extension={extension} />
    </div>
    <div className="custom-viewport" hidden={!rect}
      style={rect ? { left: rect.x, top: rect.y, width: rect.width, height: rect.height } : undefined}>
      {surfaces.map(item => <ActivitySurface key={item.id} contribution={item} active={visible === item}
        resolvedTheme={resolved} themeVariables={componentVariables} surface="activity" onOpenView={openView} />)}
    </div>
    {confirmation && <TrustedDialog close={confirmation.cancel}>
      <h2 id="interface-dialog-title">{confirmation.text}</h2>
      <p>来自桌面插件 {choice.provider.state.manifest.name}（{choice.provider.pluginId}）。</p>
      <footer><button type="button" onClick={confirmation.cancel}>取消</button>
        <button type="button" className="theme-accept" onClick={confirmation.accept}>确认</button></footer>
    </TrustedDialog>}
  </>
}
