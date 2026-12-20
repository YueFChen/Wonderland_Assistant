import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { useNotifications } from '../components/Notifications'
import { isWebClient } from '../core/transport'
import { usePlugins } from '../plugins/api'
import { buildContributionRegistry } from '../plugins/contributions'
import { completePluginUiCommand, type CliPluginUiCommand } from '../plugins/cliUiCommandBus'
import { useTheme } from '../theme/ThemeProvider'
import { InterfaceProvider } from './context'
import { InterfaceManager } from './InterfaceSettings'
import { ShellDesktop } from './ShellDesktop'
import { activeChoices, choicesFor, readGrants, shellSlot, storageKey, type Choice, type Grants } from './policy'
import './interfaces.css'

export function InterfaceHost({ children }: { children: ReactNode }) {
  if (isWebClient) return children
  return <DesktopHost>{children}</DesktopHost>
}

function DesktopHost({ children }: { children: ReactNode }) {
  const { safeMode, restoreBuiltIn } = useTheme()
  const { states, error } = usePlugins()
  const { notify } = useNotifications()
  const navigate = useNavigate()
  const items = useMemo(() => buildContributionRegistry(states), [states])
  const choices = useMemo(() => choicesFor(items), [items])
  const [grants, setGrants] = useState(() => readGrants(() => localStorage))
  const latest = useRef(grants)
  const [managing, setManaging] = useState(false)
  const [builtin, setBuiltin] = useState(false)
  const active = useMemo(() => activeChoices(safeMode || error ? [] : choices, grants), [choices, grants, safeMode, error])
  const shell = active.get(shellSlot)
  const settled = states && !error && !states.some(state => state.installation === 'checking')

  const save = useCallback((next: Grants) => {
    latest.current = next
    setGrants(next)
    try {
      const temporary = new Set(choices.filter(c => !c.persistent).map(c => c.token))
      const saved = [...next].filter(([, token]) => !temporary.has(token))
      if (saved.length) localStorage.setItem(storageKey, JSON.stringify(saved))
      else localStorage.removeItem(storageKey)
    } catch {
      notify('界面选择仅在本次运行生效，请检查本地存储空间。', { tone: 'warning' })
    }
  }, [choices, notify])

  const remove = useCallback((choice: Choice, reason?: string) => {
    if (latest.current.get(choice.slot) !== choice.token) return
    const next = new Map(latest.current)
    next.delete(choice.slot)
    save(next)
    if (choice.slot === shellSlot) setBuiltin(false)
    if (reason) notify('已恢复原界面。' + reason, { tone: 'warning' })
  }, [notify, save])

  useEffect(() => {
    if (safeMode || !settled || grants !== latest.current || grants.size === active.size) return
    save(new Map([...active].map(([slot, choice]) => [slot, choice.token])))
    notify('插件已变更或不可用，相关入口已恢复原界面。', { tone: 'warning' })
  }, [safeMode, settled, grants, active, save, notify])

  const reset = useCallback(() => {
    save(new Map())
    restoreBuiltIn()
    setManaging(false)
    setBuiltin(false)
    void navigate('/', { replace: true })
    notify('已恢复内置桌面、插件原界面与内置主题。')
  }, [save, restoreBuiltIn, navigate, notify])

  useEffect(() => {
    if (!active.size) return
    const recover = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && event.code === 'KeyR') {
        event.preventDefault()
        reset()
      }
    }
    // CLI commands belong exclusively to the original contribution.
    const command = (event: Event) => {
      const { contributionId, requestId } = (event as CustomEvent<CliPluginUiCommand>).detail
      if (active.has(contributionId) || (shell && !builtin && items.some(i => i.id === contributionId && i.kind === 'view'))) {
        completePluginUiCommand(requestId, null, { code: 'CONTRIBUTION_CLOSED', message: '请先恢复原插件界面再执行此命令。' })
      }
    }
    window.addEventListener('keydown', recover, true)
    window.addEventListener('wonderland:cli-ui-command', command, true)
    return () => {
      window.removeEventListener('keydown', recover, true)
      window.removeEventListener('wonderland:cli-ui-command', command, true)
    }
  }, [reset, active, items, shell, builtin])

  const manage = useCallback(() => setManaging(true), [])
  const openBuiltin = (page: 'settings' | 'plugins' | 'workspace') => {
    setBuiltin(true)
    void navigate({ settings: '/workspace/settings', plugins: '/workspace?view=plugins', workspace: '/workspace' }[page])
  }
  const custom = shell && !builtin
  return <InterfaceProvider value={{ active, safe: safeMode, manage, fail: remove }}>
    {custom ? <ShellBoundary key={shell.token} fail={() => remove(shell, '桌面渲染失败。')}>
      <ShellDesktop choice={shell} items={items} openBuiltin={openBuiltin} reset={() => remove(shell)} />
    </ShellBoundary> : children}
    {(active.size > 0 || safeMode) && <aside className="theme-rescue interface-rescue">
      {shell && builtin && <button type="button" onClick={() => setBuiltin(false)}>返回自定义界面</button>}
      <button type="button" onClick={manage} title="界面管理与恢复" aria-label="界面管理与恢复"><ShieldCheck size={19} /></button>
    </aside>}
    {managing && <InterfaceManager choices={choices} active={active} safe={safeMode || Boolean(error)}
      close={() => setManaging(false)} reset={reset} remove={choice => remove(choice)}
      select={choice => {
        if (safeMode || error || choice.issue) return
        save(new Map(latest.current).set(choice.slot, choice.token))
        if (choice.slot === shellSlot) setBuiltin(false)
        setManaging(false)
      }} />}
  </InterfaceProvider>
}

class ShellBoundary extends Component<{ fail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.fail() }
  render() { return this.state.failed ? null : this.props.children }
}
