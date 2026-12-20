import { invoke, isWebClient } from '../core/transport'

// Shared by the startup loader and the React entry point so restored activities cannot race safe mode.
export const safeUi = isWebClient ? Promise.resolve(false)
  : invoke<boolean>('ui_safe_mode').then(value => value !== false, () => true)
