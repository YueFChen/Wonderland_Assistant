import type { WorkspaceContribution } from './contributions.ts'
import type { SurfaceExtension } from '../shell/surface.ts'

type Kind = SurfaceExtension['kind']

export function allowsExtension(item: Pick<WorkspaceContribution, 'kind' | 'status' | 'integrations'>,
  surface: 'activity' | 'view', kind: Kind, web: boolean) {
  return !web && surface === 'activity' && item.kind === 'activity' &&
    item.status === 'ready' && item.integrations.includes('ui.' + kind)
}

export function extensionMethod(kind: Kind, method: string) {
  return method.startsWith('core.ui.' + kind + '.')
}

/** Give a newly visible document a fresh response window after browser timer throttling. */
export class ExtensionHeartbeat {
  private missed = 0

  reset = () => { this.missed = 0 }

  tick(hidden: boolean) {
    if (hidden) { this.reset(); return 'wait' }
    if (this.missed >= 3) return 'failed'
    this.missed++
    return 'ping'
  }
}

/** Each call retains its original dispatcher. Late completions cannot settle a reused request ID. */
export class ExtensionCalls {
  private readonly pending = new Map<string, (notify: boolean) => void>()

  has(id: string) { return this.pending.has(id) }

  async run(extension: SurfaceExtension, id: string, method: string, params: unknown, timeout: number | undefined,
    reply: (result: unknown) => void, reject: (error: unknown) => void) {
    const cancel = (notify: boolean) => {
      extension.cancel(id)
      if (notify) reject({ code: 'CANCELLED', message: '插件界面已隐藏。' })
    }
    this.pending.set(id, cancel)
    try {
      const result = await extension.request(method, params, id, timeout)
      if (this.pending.get(id) === cancel) reply(result)
    } catch (cause) {
      if (this.pending.get(id) === cancel) reject(cause)
    } finally {
      if (this.pending.get(id) === cancel) this.pending.delete(id)
    }
  }

  cancel(id: string, notify = false) {
    const cancel = this.pending.get(id)
    this.pending.delete(id)
    cancel?.(notify)
  }

  clear(notify = false) {
    for (const id of this.pending.keys()) this.cancel(id, notify)
  }
}
