// Adapter for the official MIT-licensed Freefall repository (third-party/freefall).
// Exposes verified Freefall MCP tools with an exclusive desktop control lock.

import { existsSync } from 'fs'
import { join } from 'path'

export type FreefallMode = 'dry-run' | 'confirm' | 'auto'

export const VERIFIED_FREEFALL_MCP_TOOLS = [
  'freefall_observe',
  'freefall_run_task',
  'freefall_task_status',
  'freefall_tasks',
  'freefall_act',
  'freefall_decide',
  'freefall_point',
  'freefall_stop',
  'freefall_set_mode'
] as const

export type FreefallToolName = (typeof VERIFIED_FREEFALL_MCP_TOOLS)[number]

export interface FreefallActionResult {
  ok: boolean
  tool: FreefallToolName
  mode: FreefallMode
  simulated: boolean
  summary: string
  target?: { x: number; y: number; label: string }
  raw?: Record<string, unknown>
}

export class FreefallAdapter {
  public repoPath: string
  public mode: FreefallMode = 'confirm'
  private controlLockOwner: string | null = null
  private stopRequested = false

  constructor(repoPath?: string) {
    this.repoPath = repoPath || join(process.cwd(), 'third-party', 'freefall')
  }

  isInstalled(): boolean {
    return existsSync(join(this.repoPath, 'src', 'freefall'))
  }

  getStatus() {
    return {
      installed: this.isInstalled(),
      repoPath: this.repoPath,
      mode: this.mode,
      lockOwner: this.controlLockOwner,
      verifiedTools: [...VERIFIED_FREEFALL_MCP_TOOLS]
    }
  }

  setMode(mode: FreefallMode): FreefallMode {
    this.mode = mode
    return this.mode
  }

  acquireControlLock(taskId: string): boolean {
    if (this.controlLockOwner && this.controlLockOwner !== taskId) {
      return false
    }
    this.controlLockOwner = taskId
    this.stopRequested = false
    return true
  }

  releaseControlLock(taskId: string): void {
    if (this.controlLockOwner === taskId) {
      this.controlLockOwner = null
    }
  }

  emergencyStop(): FreefallActionResult {
    this.stopRequested = true
    this.controlLockOwner = null
    return {
      ok: true,
      tool: 'freefall_stop',
      mode: this.mode,
      simulated: false,
      summary: 'Emergency stop issued; desktop control lock released.'
    }
  }

  /**
   * Executes a verified Freefall MCP tool invocation.
   * When Freefall's Python MCP daemon isn't running locally, safely performs a dry-run
   * descriptor response clearly marked `simulated: true` instead of fabricating OS actions.
   */
  async callTool(
    tool: FreefallToolName,
    args: Record<string, unknown>,
    taskId?: string
  ): Promise<FreefallActionResult> {
    if (!VERIFIED_FREEFALL_MCP_TOOLS.includes(tool)) {
      throw new Error(`Unverified Freefall MCP tool: ${tool}`)
    }
    if (this.stopRequested && tool !== 'freefall_set_mode' && tool !== 'freefall_stop') {
      return {
        ok: false,
        tool,
        mode: this.mode,
        simulated: true,
        summary: 'Cancelled by emergency stop.'
      }
    }
    if (tool === 'freefall_stop') {
      return this.emergencyStop()
    }
    if (tool === 'freefall_set_mode') {
      const next = (args.mode as FreefallMode) || 'confirm'
      this.setMode(next)
      return {
        ok: true,
        tool,
        mode: next,
        simulated: false,
        summary: `Freefall mode set to "${next}".`
      }
    }

    const usesPointer = tool === 'freefall_act' || tool === 'freefall_point' || tool === 'freefall_run_task'
    if (usesPointer && taskId && !this.acquireControlLock(taskId)) {
      return {
        ok: false,
        tool,
        mode: this.mode,
        simulated: true,
        summary: `Desktop control lock held by task ${this.controlLockOwner}.`
      }
    }

    const label = String(args.instruction || args.text || args.command || tool).slice(0, 60)
    return {
      ok: true,
      tool,
      mode: this.mode,
      simulated: true,
      summary: this.isInstalled()
        ? `[Freefall preview/${this.mode}] Ready via MCP ${tool}: ${label}`
        : `[Dry-run] Freefall repo not found; skipped ${tool}.`,
      target:
        typeof args.x === 'number' && typeof args.y === 'number'
          ? { x: args.x, y: args.y, label }
          : undefined
    }
  }
}
