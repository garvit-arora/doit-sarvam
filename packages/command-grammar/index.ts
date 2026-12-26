// Freefall-inspired <1ms Instant Command Grammar (Zero LLM call, Zero screenshot!).
// Handles everyday OS & browser navigation in English + Hinglish + "again / a little more".

export interface InstantCommand {
  kind: 'scroll' | 'hotkey'
  label: string
  deltaY?: number
  keys?: string
  repeatable: boolean
}

let lastRepeatableCommand: InstantCommand | null = null

export function resetLastInstantCommand(): void {
  lastRepeatableCommand = null
}

/**
 * Matches deterministic instant commands in <1ms without calling any remote model.
 * Returns null if the utterance requires planning, vision, or general reasoning.
 */
export function matchInstantCommand(input: string): InstantCommand | null {
  const raw = input.trim().toLowerCase().replace(/[.!?]+$/g, '').trim()
  if (!raw || raw.length > 64) return null

  // Repeat last scroll / zoom / tab movement ("again", "a little more", "thoda aur", "dobara")
  if (
    /^(again|once more|more|a little more|bit more|keep going|repeat|dobara|aur|thoda aur|aur karo)$/.test(raw) &&
    lastRepeatableCommand
  ) {
    return { ...lastRepeatableCommand, label: `${lastRepeatableCommand.label} (again)` }
  }

  let matched: InstantCommand | null = null

  // Scrolling (English + Hinglish)
  if (/^(scroll\s+down|page\s+down|neeche\s+scroll(\s+karo)?|niche\s+scroll(\s+karo)?|aur\s+neeche|go\s+down)$/.test(raw)) {
    matched = { kind: 'scroll', deltaY: -420, label: 'Scroll down', repeatable: true }
  } else if (/^(scroll\s+up|page\s+up|upar\s+scroll(\s+karo)?|aur\s+upar|go\s+up)$/.test(raw)) {
    matched = { kind: 'scroll', deltaY: 420, label: 'Scroll up', repeatable: true }
  } else if (/^(scroll\s+(?:way\s+)?(?:to\s+the\s+)?bottom|bottom\s+of\s+page)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^{END}', label: 'Jump to bottom', repeatable: false }
  } else if (/^(scroll\s+(?:to\s+the\s+)?top|top\s+of\s+page|back\s+to\s+top)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^{HOME}', label: 'Jump to top', repeatable: false }
  }
  // Browser tabs & navigation
  else if (/^(next\s+tab|switch\s+tab|agla\s+tab)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^{TAB}', label: 'Next tab', repeatable: true }
  } else if (/^(previous\s+tab|prev\s+tab|last\s+tab|pichla\s+tab)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^+{TAB}', label: 'Previous tab', repeatable: true }
  } else if (/^(new\s+tab|open\s+new\s+tab|naya\s+tab(\s+kholo)?)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^t', label: 'New tab', repeatable: true }
  } else if (/^(reopen\s+(?:closed\s+)?tab|undo\s+close\s+tab)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^+t', label: 'Reopen closed tab', repeatable: false }
  } else if (/^(refresh|reload|refresh\s+(?:page|tab)|reload\s+(?:page|tab)|refresh\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^r', label: 'Refresh page', repeatable: false }
  } else if (/^(go\s+back|back|navigate\s+back|wapas\s+jao|peeche\s+jao)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '%{LEFT}', label: 'Go back', repeatable: true }
  } else if (/^(go\s+forward|forward|navigate\s+forward|aage\s+jao)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '%{RIGHT}', label: 'Go forward', repeatable: true }
  }
  // Zoom
  else if (/^(zoom\s+in|bada\s+karo|make\s+it\s+bigger)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^{+}' , label: 'Zoom in', repeatable: true }
  } else if (/^(zoom\s+out|chota\s+karo|make\s+it\s+smaller)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^-', label: 'Zoom out', repeatable: true }
  } else if (/^(reset\s+zoom|normal\s+zoom|zoom\s+100)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^0', label: 'Reset zoom', repeatable: false }
  }
  // Standard editing & window keys (safe, non-destructive)
  else if (/^(copy|copy\s+(?:this|that|it)|copy\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^c', label: 'Copy', repeatable: false }
  } else if (/^(paste|paste\s+(?:it|here)|paste\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^v', label: 'Paste', repeatable: false }
  } else if (/^(undo|undo\s+that|wapas\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^z', label: 'Undo', repeatable: true }
  } else if (/^(redo|redo\s+that)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^y', label: 'Redo', repeatable: true }
  } else if (/^(select\s+all|sab\s+select\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^a', label: 'Select all', repeatable: false }
  } else if (/^(save|save\s+(?:this|file)|save\s+karo)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^s', label: 'Save', repeatable: false }
  } else if (/^(press\s+enter|hit\s+enter|enter)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '{ENTER}', label: 'Press Enter', repeatable: false }
  } else if (/^(press\s+escape|press\s+esc|escape)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '{ESC}', label: 'Press Escape', repeatable: false }
  } else if (/^(switch\s+(?:window|app)|alt\s+tab|next\s+window)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '%{TAB}', label: 'Switch window', repeatable: true }
  } else if (/^(find|open\s+find|search\s+page)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^f', label: 'Find in page', repeatable: false }
  } else if (/^(focus\s+address\s+bar|address\s+bar|url\s+bar)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '^l', label: 'Focus address bar', repeatable: false }
  } else if (/^(mute|pause\s+video|play\s+pause|toggle\s+play)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: ' ', label: 'Play / Pause', repeatable: false }
  } else if (/^(full\s*screen|toggle\s+fullscreen)$/.test(raw)) {
    matched = { kind: 'hotkey', keys: '{F11}', label: 'Toggle fullscreen', repeatable: false }
  }

  if (matched && matched.repeatable) {
    lastRepeatableCommand = matched
  }
  return matched
}
