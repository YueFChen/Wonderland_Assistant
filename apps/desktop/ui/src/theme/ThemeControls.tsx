import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { providerStore } from './providerStore'

type View = ReturnType<typeof providerStore.getSnapshot>

export function ThemeControls({ state }: { state: View }) {
  const { active, preview, confirming, expiresAt } = state
  const dialog = useRef<HTMLDialogElement>(null)
  const [now, setNow] = useState(Date.now)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!confirming || !element) return
    const previous = document.activeElement
    element.showModal()
    element.querySelector('button')?.focus()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [confirming])
  useEffect(() => {
    if (!expiresAt) return
    const tick = () => {
      if (Date.now() >= expiresAt) providerStore.cancel()
      else setNow(Date.now())
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [expiresAt])
  useEffect(() => {
    if (!preview && !active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && preview) providerStore.cancel()
      if (event.ctrlKey && event.altKey && event.code === 'KeyT') {
        event.preventDefault()
        providerStore.reset()
      }
    }
    const hidden = () => { if (document.hidden) providerStore.cancel() }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [preview, active])
  if (!preview) return null
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  if (!confirming) return (
    <aside className="theme-rescue theme-preview-strip" aria-label="主题预览">
      <strong>预览 · {preview.preset.name}</strong>
      <span>{seconds} 秒后还原</span>
      <button type="button" onClick={() => providerStore.cancel()}>退出预览</button>
    </aside>
  )
  return (
    <dialog ref={dialog} className="theme-rescue theme-confirm" aria-labelledby="theme-confirm-title"
      onCancel={event => { event.preventDefault(); providerStore.cancel() }}>
      <h2 id="theme-confirm-title">应用「{preview.preset.name}」到整个 Core？</h2>
      <p>来自 {preview.name}（{preview.id}）。主题将影响桌面界面和跟随 Core 配色的插件。</p>
      <p>可在设置的「外观」中恢复，或在 Core 主窗口按 <kbd className="whitespace-nowrap">Ctrl + Alt + T</kbd>。</p>
      <footer>
        <span>{seconds} 秒后取消</span>
        <button type="button" onClick={() => providerStore.cancel()}>取消</button>
        <button type="button" className="theme-accept" onClick={providerStore.confirm}>应用主题</button>
      </footer>
    </dialog>
  )
}
