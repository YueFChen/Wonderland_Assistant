import type { ShellState } from '@wonderland/plugin-ui-sdk'

export interface SurfaceExtension {
  kind: 'shell' | 'override'
  request: (method: string, params: unknown, requestId: string, timeoutMs?: number) => Promise<unknown>
  cancel: (requestId: string) => void
  onFailure: (reason: string) => void
  onReady: () => void
  snapshot?: ShellState
}
