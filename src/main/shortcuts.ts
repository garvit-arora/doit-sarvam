// Configurable global shortcut registration with conflict reporting.

import { globalShortcut } from 'electron'
import type { ShortcutConfig } from '../../packages/shared/types'

export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  activateVoice: 'Super+Shift+F23',
  emergencyStop: 'CommandOrControl+Shift+X',
  openTasks: 'CommandOrControl+Shift+D',
  openSettings: 'CommandOrControl+Shift+,'
}

export interface ShortcutActions {
  activateVoice: () => void
  emergencyStop: () => void
  openTasks: () => void
  openSettings: () => void
}

export function registerDoitShortcuts(
  config: ShortcutConfig,
  actions: ShortcutActions
): Record<string, string> {
  globalShortcut.unregisterAll()
  const errors: Record<string, string> = {}

  const bindings: Array<[keyof ShortcutConfig, () => void]> = [
    ['activateVoice', actions.activateVoice],
    ['emergencyStop', actions.emergencyStop],
    ['openTasks', actions.openTasks],
    ['openSettings', actions.openSettings]
  ]

  for (const [key, handler] of bindings) {
    const accelerator = config[key]
    if (!accelerator) continue
    try {
      const ok = globalShortcut.register(accelerator, handler)
      if (!ok) {
        errors[key] = `Shortcut "${accelerator}" is already in use by another app.`
      }
    } catch (err) {
      errors[key] = err instanceof Error ? err.message : `Invalid shortcut: ${accelerator}`
    }
  }

  // Always also bind Ctrl+Shift+Space as a reliable backup alongside the Windows Copilot key (Super+Shift+F23)
  if (config.activateVoice !== 'CommandOrControl+Shift+Space') {
    try {
      globalShortcut.register('CommandOrControl+Shift+Space', actions.activateVoice)
    } catch {
      // ignore if already taken
    }
  }

  return errors
}
