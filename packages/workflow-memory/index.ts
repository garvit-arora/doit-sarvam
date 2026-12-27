// Persistent local memory & Teach-and-Repeat reusable skill registry.
// Zero raw screenshot or microphone audio retention by default.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { MemoryEntry, ReusableSkill } from '../shared/types'
import { foldSpokenCommand } from '../shared/voiceTurn'

interface PersistedMemoryState {
  enabled: boolean
  entries: MemoryEntry[]
  skills: ReusableSkill[]
  appNotes?: Record<string, string[]>
}

export class WorkflowMemoryStore {
  private filePath: string | null
  public enabled = true
  private entries: MemoryEntry[] = []
  private skills: ReusableSkill[] = []
  private appNotes: Record<string, string[]> = {}

  constructor(storageDir?: string) {
    if (storageDir) {
      if (!existsSync(storageDir)) mkdirSync(storageDir, { recursive: true })
      this.filePath = join(storageDir, 'doit-memory.json')
      this.load()
    } else {
      this.filePath = null
    }
    if (this.skills.length === 0) {
      this.seedDefaultSkills()
    }
  }

  private seedDefaultSkills(): void {
    this.skills = [
      {
        id: 'skill_organize_downloads',
        name: 'Organize Assignment Downloads',
        description: 'Sort downloaded assignment PDFs and docs into subject folders.',
        triggerPhrases: ['organize assignments', 'sort downloads', 'college folder'],
        parameters: ['sourceFolder', 'subject'],
        steps: [
          {
            title: 'Scan target folder',
            route: 'direct-api',
            tool: 'fs_list',
            argsTemplate: { folder: '{{sourceFolder}}' }
          },
          {
            title: 'Verify destination structure',
            route: 'direct-api',
            tool: 'fs_verify',
            argsTemplate: { folder: '{{sourceFolder}}/{{subject}}' }
          }
        ],
        preconditions: ['Folder access granted by user'],
        postconditions: ['Organized files verified on disk'],
        createdAt: new Date().toISOString(),
        runCount: 0
      }
    ]
  }

  private load(): void {
    if (!this.filePath || !existsSync(this.filePath)) return
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as PersistedMemoryState
      this.enabled = parsed.enabled ?? true
      this.entries = Array.isArray(parsed.entries) ? parsed.entries : []
      this.skills = Array.isArray(parsed.skills) ? parsed.skills : []
      this.appNotes = parsed.appNotes && typeof parsed.appNotes === 'object' ? parsed.appNotes : {}
    } catch {
      this.entries = []
      this.skills = []
      this.appNotes = {}
    }
  }

  private save(): void {
    if (!this.filePath) return
    try {
      const payload: PersistedMemoryState = {
        enabled: this.enabled,
        entries: this.entries.slice(0, 300),
        skills: this.skills.slice(0, 100),
        appNotes: this.appNotes
      }
      writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf-8')
    } catch {
      // ignore disk errors
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    this.save()
  }

  remember(category: MemoryEntry['category'], key: string, value: string): MemoryEntry | null {
    if (!this.enabled) return null
    const entry: MemoryEntry = {
      id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      category,
      key: key.trim(),
      value: value.trim().slice(0, 400),
      createdAt: new Date().toISOString(),
      enabled: true
    }
    this.entries.unshift(entry)
    this.save()
    return entry
  }

  retrieveRelevant(query: string, limit = 5): MemoryEntry[] {
    if (!this.enabled) return []
    const tokens = new Set(query.toLowerCase().split(/\W+/).filter((t) => t.length > 2))
    return this.entries
      .filter((e) => e.enabled)
      .map((entry) => {
        const hay = `${entry.key} ${entry.value}`.toLowerCase()
        let score = 0
        for (const tok of tokens) {
          if (hay.includes(tok)) score += 1
        }
        return { entry, score }
      })
      .filter((x) => x.score > 0 || tokens.size === 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => x.entry)
  }

  listEntries(): MemoryEntry[] {
    return this.entries
  }

  /** Freefall-style per-app custom notes (up to 10 apps, 5 notes each, sent ONLY when that app is active). */
  getAppNotes(): Record<string, string[]> {
    return { ...this.appNotes }
  }

  addAppNote(appName: string, note: string): Record<string, string[]> {
    const key = appName.trim()
    const clean = note.trim().slice(0, 240)
    if (!key || !clean) return this.getAppNotes()
    const existingKeys = Object.keys(this.appNotes)
    if (!this.appNotes[key] && existingKeys.length >= 10) return this.getAppNotes()
    const list = this.appNotes[key] ? [...this.appNotes[key]] : []
    if (list.length < 5) {
      list.push(clean)
      this.appNotes[key] = list
      this.save()
    }
    return this.getAppNotes()
  }

  removeAppNote(appName: string, index: number): Record<string, string[]> {
    const key = appName.trim()
    const list = this.appNotes[key]
    if (!list) return this.getAppNotes()
    list.splice(index, 1)
    if (list.length === 0) delete this.appNotes[key]
    this.save()
    return this.getAppNotes()
  }

  getNotesForWindow(processName: string, windowTitle: string): string[] {
    if (!this.enabled) return []
    const hay = `${processName} ${windowTitle}`.toLowerCase()
    const out: string[] = []
    for (const [appKey, notes] of Object.entries(this.appNotes)) {
      const k = appKey.toLowerCase().trim()
      if (k && hay.includes(k)) {
        out.push(...notes)
      }
    }
    return out
  }

  deleteEntry(id: string): boolean {
    const before = this.entries.length
    this.entries = this.entries.filter((e) => e.id !== id)
    this.save()
    return this.entries.length < before
  }

  clearAll(): void {
    this.entries = []
    this.save()
  }

  listSkills(): ReusableSkill[] {
    return this.skills
  }

  registerSkill(skill: Omit<ReusableSkill, 'id' | 'createdAt' | 'runCount'>): ReusableSkill {
    const created: ReusableSkill = {
      ...skill,
      id: `skill_${Date.now().toString(36)}`,
      createdAt: new Date().toISOString(),
      runCount: 0
    }
    this.skills.unshift(created)
    this.save()
    return created
  }

  matchSkill(intent: string): ReusableSkill | null {
    const lower = intent.toLowerCase()
    for (const s of this.skills) {
      if (s.triggerPhrases.some((p) => lower.includes(p.toLowerCase()))) {
        return s
      }
    }
    return null
  }

  matchReplaySkill(intent: string): ReusableSkill | null {
    const command = foldSpokenCommand(intent)
    if (!command) return null
    return this.skills.find((skill) => {
      if (!skill.replayIntent) return false
      const original = foldSpokenCommand(skill.replayIntent)
      return command === original || command === `run ${original}` ||
        skill.triggerPhrases.some((phrase) => foldSpokenCommand(phrase) === command)
    }) ?? null
  }

  incrementSkillRun(id: string): void {
    const found = this.skills.find((s) => s.id === id)
    if (found) {
      found.runCount += 1
      this.save()
    }
  }
}
