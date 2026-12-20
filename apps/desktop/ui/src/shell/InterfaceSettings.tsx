import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { PanelsTopLeft } from 'lucide-react'
import { useInterfaces } from './context'
import { shellSlot, type Choice } from './policy'

export function InterfaceSettings() {
  const ui = useInterfaces()
  const desktop = ui?.active.get(shellSlot)?.provider.state.manifest.name
  const count = (ui?.active.size ?? 0) - Number(Boolean(desktop))
  return <div className="glass-card flex flex-wrap items-center gap-4 rounded-card p-4">
    <PanelsTopLeft aria-hidden size={20} className="text-ink-muted" />
    <div className="min-w-0 flex-1">
      <h3 className="text-sm font-semibold text-ink">{ui?.safe ? '安全界面模式' : desktop ?? 'Core 内置界面'}</h3>
      <p className="mt-1 text-xs text-ink-muted">{count ? '已替换 ' + count + ' 个插件入口' : '更换整个桌面，或单独替换某个插件的界面。'}</p>
    </div>
    <button type="button" className="app-button" onClick={ui?.manage}>管理界面</button>
  </div>
}

export function TrustedDialog({ close, children }: { close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    const previous = document.activeElement
    element.showModal()
    element.querySelector('button')?.focus()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  return <dialog ref={ref} className="theme-rescue theme-confirm interface-dialog" aria-labelledby="interface-dialog-title"
    onCancel={event => { event.preventDefault(); close() }}>{children}</dialog>
}

export function InterfaceManager({ choices, active, safe, close, select, remove, reset }: {
  choices: Choice[]
  active: Map<string, Choice>
  safe: boolean
  close: () => void
  select: (choice: Choice) => void
  remove: (choice: Choice) => void
  reset: () => void
}) {
  const [pending, setPending] = useState<string | null>(null)
  const choice = choices.find(item => item.token === pending && !item.issue)
  if (choice && !safe) {
    const { manifest, signature } = choice.provider.state
    const cancel = () => setPending(null)
    return <TrustedDialog key="consent" close={cancel}>
      <h2 id="interface-dialog-title">{choice.rule ? '允许替换插件界面？' : '允许接管 Core 桌面？'}</h2>
      <p><strong>{manifest.name}</strong> · {manifest.version}<br /><code>{manifest.id}</code></p>
      <p>{signature.publicKey ? <>发布者公钥 <code>{signature.publicKey}</code></> : '此插件未签名，请确认来源可信。'}</p>
      {choice.rule && choice.target ? <>
        <p>目标为 {choice.target.state.manifest.name} {choice.target.state.manifest.version} 的「{choice.target.title}」入口。</p>
        <p><code>{choice.slot}</code></p>
        <p>允许调用以下方法。界面插件可读取返回内容，写入类方法还可能修改数据。</p>
        <div className="interface-methods">{choice.rule.methods.map(method => <code key={method}>{method}</code>)}</div>
      </> : <>
        <p>此插件可重做首页、标题栏、工作区和设置，读取已安装插件列表、更新状态与首页通知，并操作窗口和导航。</p>
        <p>启停插件和更改主题仍需在 Core 中确认。右下角的恢复入口始终由 Core 保留。</p>
      </>}
      {!choice.persistent && <p>开发目录缺少包摘要，授权仅对本次运行生效。</p>}
      <footer><button type="button" onClick={cancel}>取消</button>
        <button type="button" className="theme-accept" onClick={() => select(choice)}>允许并启用</button></footer>
    </TrustedDialog>
  }
  return <TrustedDialog key="manager" close={close}>
    <header><h2 id="interface-dialog-title">界面管理</h2><button type="button" onClick={close}>关闭</button></header>
    {safe ? <p>安全模式已暂停所有界面与主题插件。正常重启可恢复原有选择，也可以在这里清除授权。</p>
      : <p>每个入口可单独指定界面，更新插件包后需要重新授权。</p>}
    {[true, false].map(shell => {
      const group = choices.filter(item => (item.slot === shellSlot) === shell)
      return <section key={String(shell)}>
        <h3>{shell ? 'Core 桌面' : '插件界面'}</h3>
        {!group.length && <div className="interface-empty">{shell ? '正在使用内置桌面，尚无可选桌面插件。' : '尚无提供替代界面的插件。'}</div>}
        {group.map(item => {
          const selected = active.get(item.slot)?.token === item.token
          const { manifest } = item.provider.state
          return <div className="interface-option" key={item.token}>
            <div><strong>{manifest.name}</strong> · {manifest.version}
              <small>{manifest.id}</small>
              {item.rule && <small>接管 {item.slot} · ≥ {item.rule.minVersion} 且 &lt; {item.rule.maxVersionExclusive}</small>}
              {item.issue && <small className="interface-issue">{item.issue}</small>}
            </div>
            <button type="button" disabled={safe || Boolean(item.issue)}
              className={selected ? '' : 'theme-accept'}
              onClick={() => selected ? remove(item) : setPending(item.token)}>
              {selected ? '恢复原界面' : '启用'}
            </button>
          </div>
        })}
      </section>
    })}
    <footer><span>恢复快捷键 Ctrl + Alt + R</span>
      <button type="button" onClick={reset}>恢复全部内置界面</button>
    </footer>
  </TrustedDialog>
}
