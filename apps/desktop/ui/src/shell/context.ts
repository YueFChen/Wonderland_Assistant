import { createContext, useContext } from 'react'
import type { Choice } from './policy'

interface InterfaceState {
  active: Map<string, Choice>
  safe: boolean
  manage: () => void
  fail: (choice: Choice, reason: string) => void
}

const context = createContext<InterfaceState | null>(null)
export const InterfaceProvider = context.Provider
export function useInterfaces() { return useContext(context) }
