// Hybrid Execution Router: selects the cheapest, safest, most structured executor first.
//   direct-api -> browser-mcp -> os-accessibility -> freefall-vision

import type { ExecutionRoute } from '../shared/types'

export interface RouteDecision {
  route: ExecutionRoute
  tool: string
  reason: string
  usesDesktopControl: boolean
}

export function selectExecutionRoute(stepDescription: string): RouteDecision {
  const lower = stepDescription.toLowerCase()

  // 1. Direct API / MCP tool (cheapest, most reliable, zero screenshots)
  if (
    /\b(calendar|gmail|email|drive|github|issue|pull request|folder|file|organize|scan|deadline|read|write|verify|save|schedule|reminder)\b/.test(
      lower
    ) &&
    !/\b(click|hover|drag|open\s+browser|fill\s+form|screenshot|ui)\b/.test(lower)
  ) {
    return {
      route: 'direct-api',
      tool: /\b(file|folder|organize|scan|verify)\b/.test(lower)
        ? 'fs_tool'
        : /\b(github|issue|pr)\b/.test(lower)
        ? 'github_mcp'
        : /\b(calendar|deadline|schedule)\b/.test(lower)
        ? 'google_calendar_api'
        : 'workspace_api',
      reason: 'Structured API/MCP tool available; avoids screenshot inference.',
      usesDesktopControl: false
    }
  }

  // 2. Structured browser automation (Playwright MCP)
  if (/\b(chrome|edge|browser|tab|webpage|website|portal|form|upload|login|url|http)\b/.test(lower)) {
    return {
      route: 'browser-mcp',
      tool: 'playwright_mcp',
      reason: 'Web workflow handled via Playwright MCP DOM selectors.',
      usesDesktopControl: false
    }
  }

  // 3. Native OS accessibility automation (pywinauto / UIA)
  if (/\b(window|dialog|menu|shortcut|notepad|explorer|excel|word|settings|focus|hotkey)\b/.test(lower)) {
    return {
      route: 'os-accessibility',
      tool: 'uia_bridge',
      reason: 'Native Windows application supports accessibility controls.',
      usesDesktopControl: true
    }
  }

  // 4. Freefall visual computer use fallback
  return {
    route: 'freefall-vision',
    tool: 'freefall_run_task',
    reason: 'No structured control matched; falling back to Freefall visual grounding.',
    usesDesktopControl: true
  }
}
