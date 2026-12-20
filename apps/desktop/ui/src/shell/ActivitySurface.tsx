import { useRef } from 'react'
import { createRequestId, type OverrideState } from '@wonderland/plugin-ui-sdk'
import { invoke } from '../core/transport'
import { RawPluginSurface, type PluginSurfaceProps } from '../pages/PluginPage'
import { pluginApi } from '../plugins/api'
import { useInterfaces } from './context'
import { getParams, type Choice } from './policy'
import type { SurfaceExtension } from './surface'

export function ActivitySurface(props: PluginSurfaceProps) {
  const ui = useInterfaces()
  const choice = ui?.active.get(props.contribution.id)
  if (!choice?.target || !choice.rule || !ui ||
      choice.target.state.lifecycle?.packageRevision !== props.contribution.state.lifecycle?.packageRevision ||
      choice.target.state.packageDigest !== props.contribution.state.packageDigest) return <RawPluginSurface {...props} />
  // An inactive replacement must not run its initial backend queries in a hidden tab.
  if (!props.active) return null
  return <Replacement key={choice.token + ':' + choice.target.state.lifecycle?.packageRevision}
    {...props} choice={choice} fail={ui.fail} />
}

function Replacement({ choice, fail, ...props }: PluginSurfaceProps & {
  choice: Choice
  fail: (choice: Choice, reason: string) => void
}) {
  const pending = useRef(new Map<string, string>())
  const { provider } = choice
  const target = choice.target!
  const rule = choice.rule!
  const extension: SurfaceExtension = {
    kind: 'override',
    onReady() {},
    onFailure: reason => fail(choice, reason),
    cancel(id) {
      const hostId = pending.current.get(id)
      pending.current.delete(id)
      if (hostId) void pluginApi.cancel(target.pluginId, hostId).catch(() => undefined)
    },
    async request(action, input, id, timeoutMs) {
      if (action === 'core.ui.override.get') {
        return {
          pluginId: target.pluginId, contributionId: target.contributionId,
          name: target.state.manifest.name, version: target.state.manifest.version, methods: rule.methods,
        } satisfies OverrideState
      }
      const { method, params } = getParams(input)
      if (action !== 'core.ui.override.call' || typeof method !== 'string' ||
        !rule.methods.includes(method) || method.startsWith('core.')) throw new Error('该方法未获界面接管授权。')
      const requestId = createRequestId()
      pending.current.set(id, requestId)
      try {
        return await invoke('plugins_ui_override_call', {
          providerId: provider.pluginId, providerVersion: provider.state.manifest.version,
          providerRevision: provider.state.lifecycle?.packageRevision ?? 0, providerDigest: provider.state.packageDigest,
          targetId: target.pluginId, targetVersion: target.state.manifest.version,
          targetRevision: target.state.lifecycle?.packageRevision ?? 0, targetDigest: target.state.packageDigest,
          contributionId: target.contributionId, method, params: params === undefined ? {} : params, requestId, timeoutMs,
        })
      } finally {
        if (pending.current.get(id) === requestId) pending.current.delete(id)
      }
    },
  }
  return <RawPluginSurface {...props} contribution={provider} surface="activity" extension={extension} />
}
