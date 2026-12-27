// Local companion actions for DOIT: clipboard, files, windows, routines,
// dictation, wake phrase, language lock, and saved profile helpers.

import { spawn } from 'child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { homedir } from 'os'
import { basename, dirname, extname, join, resolve } from 'path'

export type ReplyLanguageLock = 'auto' | 'en-IN' | 'hi-IN'

export interface CompanionPrefs {
  wakeWordEnabled: boolean
  quietMode: boolean
  replyLanguage: ReplyLanguageLock
  micConsent: boolean
  screenConsent: boolean
}

export interface CompanionProfile {
  name: string
  email: string
  phone: string
  city: string
  college: string
  resumePath: string
}

export interface UndoRecord {
  kind: 'hotkey' | 'file_move' | 'file_rename' | 'screenshot' | 'window'
  label: string
  from?: string
  to?: string
  hotkey?: string
}

export type CompanionMatch =
  | { kind: 'save_routine' }
  | { kind: 'list_routines' }
  | { kind: 'clipboard'; op: 'summarize' | 'translate' | 'rewrite' | 'reply'; targetLang?: 'Hindi' | 'English' }
  | { kind: 'read_screen'; question: string }
  | { kind: 'undo' }
  | { kind: 'history' }
  | { kind: 'quiet'; enabled: boolean }
  | { kind: 'language'; lock: ReplyLanguageLock }
  | { kind: 'wake'; enabled: boolean }
  | { kind: 'dictation'; enabled: boolean }
  | { kind: 'files'; op: FileOp }
  | { kind: 'window'; op: WindowOp; target?: string }
  | { kind: 'screenshot'; mode: 'screen' | 'window' | 'read_text' }
  | { kind: 'profile_fill' }
  | { kind: 'profile_show' }

export type FileOp =
  | { type: 'list'; folder: string }
  | { type: 'find'; query: string }
  | { type: 'sort'; folder: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'move'; from: string; folder: string }
  | { type: 'zip'; folder: string; name: string }
  | { type: 'delete'; target: string }

export type WindowOp = 'left' | 'right' | 'max' | 'min' | 'restore' | 'close' | 'minimize_others' | 'switch'

const DEFAULT_PREFS: CompanionPrefs = {
  wakeWordEnabled: false,
  quietMode: false,
  replyLanguage: 'auto',
  micConsent: false,
  screenConsent: false
}

const DEFAULT_PROFILE: CompanionProfile = {
  name: '',
  email: '',
  phone: '',
  city: '',
  college: '',
  resumePath: ''
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'])
const DOC_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.rtf', '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.md'])
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm'])
const ARCHIVE_EXT = new Set(['.zip', '.rar', '.7z', '.tar', '.gz'])

export function defaultCompanionPrefs(): CompanionPrefs {
  return { ...DEFAULT_PREFS }
}

export function defaultCompanionProfile(): CompanionProfile {
  return { ...DEFAULT_PROFILE }
}

export function parseWakeUtterance(text: string): { woke: boolean; rest: string } {
  const clean = text.trim()
  const match = clean.match(/^(?:hey|hi|ok|okay)?[,\s]*(?:do\s*it|doit)\b[\s,.:;-]*(.*)$/i)
  if (!match) return { woke: false, rest: clean }
  return { woke: true, rest: (match[1] || '').trim() }
}

export function languageLockInstruction(lock: ReplyLanguageLock): string {
  if (lock === 'hi-IN') return 'Always reply in Hindi, even if the user writes in English or Hinglish.'
  if (lock === 'en-IN') return 'Always reply in English, even if the user writes in Hindi or Hinglish.'
  return 'Match the user’s language: English, Hindi, or Hinglish.'
}

export function lockedReplyLanguage(lock: ReplyLanguageLock, detected: 'hi-IN' | 'en-IN'): 'hi-IN' | 'en-IN' {
  return lock === 'auto' ? detected : lock
}

function fold(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ')
}

export function matchCompanionAction(input: string): CompanionMatch | null {
  const raw = fold(input)
  if (!raw) return null

  if (/^(save (this|that)( as)?( a)? routine|remember this routine|save routine|is routine ko save karo)$/.test(raw)) {
    return { kind: 'save_routine' }
  }
  if (/^(list routines|show routines|my routines|saved routines)$/.test(raw)) {
    return { kind: 'list_routines' }
  }

  if (/^(summarize (this|that|the clipboard|clipboard)|clipboard summarize|iska summary|yeh summarize karo)$/.test(raw)) {
    return { kind: 'clipboard', op: 'summarize' }
  }
  if (/^(translate (this|that|clipboard)( to hindi)?|isko hindi mein|hindi mein translate)$/.test(raw)) {
    return { kind: 'clipboard', op: 'translate', targetLang: 'Hindi' }
  }
  if (/^(translate (this|that|clipboard) to english|english mein translate)$/.test(raw)) {
    return { kind: 'clipboard', op: 'translate', targetLang: 'English' }
  }
  if (/^(rewrite (this|that|clipboard)( shorter)?|make this shorter|isko chhota karo)$/.test(raw)) {
    return { kind: 'clipboard', op: 'rewrite' }
  }
  if (/^(paste a reply|reply to this|write a reply|iska reply likho)$/.test(raw)) {
    return { kind: 'clipboard', op: 'reply' }
  }

  if (
    /^(read (this|the|my) (window|screen|page|pdf|form|error)|read this pdf page|what does this (error|window|screen|pdf|form) say|explain this (form|window|screen|error|pdf|page)|screen padho|yeh padho|what is on (my )?screen)$/.test(
      raw
    )
  ) {
    return { kind: 'read_screen', question: input.trim() }
  }

  if (/^(undo( that| last action)?|undo last|wapas karo|pichla action undo)$/.test(raw)) {
    return { kind: 'undo' }
  }
  if (/^(what did you (just )?do|task history|recent tasks|show history|kya kiya)$/.test(raw)) {
    return { kind: 'history' }
  }

  if (/^(quiet mode( on)?|don't speak|do not speak|mute replies|chup raho)$/.test(raw)) {
    return { kind: 'quiet', enabled: true }
  }
  if (/^(quiet mode off|speak answers|speak replies|unmute replies)$/.test(raw)) {
    return { kind: 'quiet', enabled: false }
  }

  if (/^(always reply in english|reply in english|english only)$/.test(raw)) {
    return { kind: 'language', lock: 'en-IN' }
  }
  if (/^(always reply in hindi|reply in hindi|hindi mein jawab|hindi only)$/.test(raw)) {
    return { kind: 'language', lock: 'hi-IN' }
  }
  if (/^(reply in auto|match my language|language auto)$/.test(raw)) {
    return { kind: 'language', lock: 'auto' }
  }

  if (/^(listen for hey doit|wake word on|enable hey doit)$/.test(raw)) {
    return { kind: 'wake', enabled: true }
  }
  if (/^(stop listening for hey doit|wake word off|disable hey doit)$/.test(raw)) {
    return { kind: 'wake', enabled: false }
  }

  if (/^(start dictation|dictate|type what i say|jo main bolun type karo)$/.test(raw)) {
    return { kind: 'dictation', enabled: true }
  }
  if (/^(stop dictation|end dictation|dictation band)$/.test(raw)) {
    return { kind: 'dictation', enabled: false }
  }

  if (/^(list|show) (files|downloads|documents|desktop)$/.test(raw) || /^downloads dikhao$/.test(raw)) {
    const folder = raw.includes('document') ? 'documents' : raw.includes('desktop') ? 'desktop' : 'downloads'
    return { kind: 'files', op: { type: 'list', folder } }
  }
  const find = raw.match(/^(?:find|search for|dhundo) (?:the )?(?:file |folder )?(.+)$/)
  if (find && /\b(file|folder|downloads|documents|desktop)\b/.test(raw)) {
    return { kind: 'files', op: { type: 'find', query: find[1].replace(/\s+in\s+(downloads|documents|desktop)$/, '') } }
  }

  if (/^(sort|organize) (my )?(downloads|documents|desktop)$/.test(raw) || /^downloads (sort|organize) karo$/.test(raw)) {
    const folder = raw.includes('document') ? 'documents' : raw.includes('desktop') ? 'desktop' : 'downloads'
    return { kind: 'files', op: { type: 'sort', folder } }
  }
  const rename = raw.match(/^rename (.+) to (.+)$/)
  if (rename) return { kind: 'files', op: { type: 'rename', from: rename[1], to: rename[2] } }
  const move = raw.match(/^move (.+) to (downloads|documents|desktop)$/)
  if (move) return { kind: 'files', op: { type: 'move', from: move[1], folder: move[2] } }
  if (/^(zip|compress) (my )?(downloads|documents|desktop)$/.test(raw)) {
    const folder = raw.includes('document') ? 'documents' : raw.includes('desktop') ? 'desktop' : 'downloads'
    return { kind: 'files', op: { type: 'zip', folder, name: `${folder}-archive.zip` } }
  }
  const del = raw.match(/^delete (?:the )?(?:file |folder )?(.+)$/)
  if (del && /\b(file|folder|downloads|documents|desktop|\.[a-z0-9]{2,4})\b/.test(raw)) {
    return { kind: 'files', op: { type: 'delete', target: del[1] } }
  }

  if (
    /^(put|snap|move) (this|it|the window)( window)? (on |to )?(the )?left$/.test(raw) ||
    /^(put this on the left|window left|left side)$/.test(raw)
  ) {
    return { kind: 'window', op: 'left' }
  }
  if (
    /^(put|snap|move) (this|it|the window)( window)? (on |to )?(the )?right$/.test(raw) ||
    /^(put this on the right|window right|right side)$/.test(raw)
  ) {
    return { kind: 'window', op: 'right' }
  }
  if (/^(maximize|maximise)( this)?( window)?$/.test(raw)) return { kind: 'window', op: 'max' }
  if (/^(minimize|minimise)( this)?( window)?$/.test(raw)) return { kind: 'window', op: 'min' }
  if (/^(restore)( this)?( window)?$/.test(raw)) return { kind: 'window', op: 'restore' }
  if (/^(close (this|the) window|close window)$/.test(raw)) return { kind: 'window', op: 'close' }
  if (/^(minimize everything else|minimize other windows|show only this window)$/.test(raw)) {
    return { kind: 'window', op: 'minimize_others' }
  }
  const sw = raw.match(/^(?:switch to|focus) (?:the |my )?(.+)$/)
  if (sw && !/\b(tab|page|gmail|youtube|mail)\b/.test(sw[1])) {
    return { kind: 'window', op: 'switch', target: sw[1] }
  }

  if (/^(take a screenshot|screenshot|capture (the )?screen|screen shot|save a screenshot( of the error)?)$/.test(raw)) {
    return { kind: 'screenshot', mode: 'screen' }
  }
  if (/^(capture|screenshot) (this|the) window$/.test(raw)) {
    return { kind: 'screenshot', mode: 'window' }
  }
  if (/^(copy text from (this|the) (image|screen|window)|read text from (this|the) screen)$/.test(raw)) {
    return { kind: 'screenshot', mode: 'read_text' }
  }

  if (/^(fill (this|the) form with my (details|profile)|use my profile|fill with my details)$/.test(raw)) {
    return { kind: 'profile_fill' }
  }
  if (/^(show my profile|what is my profile)$/.test(raw)) {
    return { kind: 'profile_show' }
  }

  return null
}

export function resolveUserFolder(name: string, home = homedir()): string {
  const key = name.trim().toLowerCase()
  if (key === 'downloads') return join(home, 'Downloads')
  if (key === 'documents') return join(home, 'Documents')
  if (key === 'desktop') return join(home, 'Desktop')
  if (key === 'pictures') return join(home, 'Pictures')
  return join(home, 'Downloads')
}

export function isSafeUserPath(target: string, home = homedir()): boolean {
  const resolved = resolve(target)
  const root = resolve(home)
  const a = resolved.toLowerCase()
  const b = root.toLowerCase()
  return a === b || a.startsWith(b + '\\') || a.startsWith(b + '/')
}

function categoryForExt(ext: string): string {
  const e = ext.toLowerCase()
  if (IMAGE_EXT.has(e)) return 'Images'
  if (DOC_EXT.has(e)) return 'Documents'
  if (AUDIO_EXT.has(e)) return 'Audio'
  if (VIDEO_EXT.has(e)) return 'Video'
  if (ARCHIVE_EXT.has(e)) return 'Archives'
  return 'Other'
}

export function listFolderFiles(folder: string, limit = 30): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => {
      try {
        return statSync(join(folder, name)).isFile()
      } catch {
        return false
      }
    })
    .slice(0, limit)
}

export function findUserFiles(query: string, roots: string[], limit = 20): string[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const hits: string[] = []
  const walk = (dir: string, depth: number) => {
    if (hits.length >= limit || depth > 3 || !existsSync(dir)) return
    let names: string[] = []
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (hits.length >= limit) return
      const full = join(dir, name)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isFile() && name.toLowerCase().includes(needle)) hits.push(full)
      else if (st.isDirectory() && !name.startsWith('.')) walk(full, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)
  return hits
}

export function sortFolderByType(folder: string, home = homedir()): { moved: number; skipped: number } {
  if (!isSafeUserPath(folder, home) || !existsSync(folder)) return { moved: 0, skipped: 0 }
  let moved = 0
  let skipped = 0
  for (const name of readdirSync(folder)) {
    const from = join(folder, name)
    let st
    try {
      st = statSync(from)
    } catch {
      skipped += 1
      continue
    }
    if (!st.isFile()) {
      skipped += 1
      continue
    }
    const bucket = categoryForExt(extname(name))
    const destDir = join(folder, bucket)
    if (!existsSync(destDir)) mkdirSync(destDir, { recursive: true })
    const dest = join(destDir, name)
    if (existsSync(dest)) {
      skipped += 1
      continue
    }
    renameSync(from, dest)
    moved += 1
  }
  return { moved, skipped }
}

export function resolveNamedFile(name: string, home = homedir()): string | null {
  const clean = name.trim().replace(/^["']|["']$/g, '')
  if (!clean) return null
  if (/[\\/]/.test(clean) && isSafeUserPath(clean, home) && existsSync(clean)) return resolve(clean)
  const roots = ['downloads', 'documents', 'desktop'].map((folder) => resolveUserFolder(folder, home))
  for (const root of roots) {
    const direct = join(root, clean)
    if (existsSync(direct)) return direct
  }
  const hits = findUserFiles(clean, roots, 5)
  return hits[0] || null
}

export function renameUserFile(fromPath: string, toName: string, home = homedir()): string {
  if (!isSafeUserPath(fromPath, home)) throw new Error('That file is outside your user folders.')
  const dest = join(dirname(fromPath), basename(toName))
  if (!isSafeUserPath(dest, home)) throw new Error('That destination is outside your user folders.')
  if (existsSync(dest)) throw new Error('A file with that name already exists.')
  renameSync(fromPath, dest)
  return dest
}

export function moveUserFile(fromPath: string, destFolder: string, home = homedir()): string {
  if (!isSafeUserPath(fromPath, home) || !isSafeUserPath(destFolder, home)) {
    throw new Error('That path is outside your user folders.')
  }
  if (!existsSync(destFolder)) mkdirSync(destFolder, { recursive: true })
  const dest = join(destFolder, basename(fromPath))
  if (existsSync(dest)) throw new Error('A file with that name already exists in the destination.')
  renameSync(fromPath, dest)
  return dest
}

export function undoFileChange(
  record: { kind: 'file_move' | 'file_rename'; from: string; to: string },
  home = homedir()
): string {
  if (!record.from || !record.to) throw new Error('Nothing to undo.')
  if (record.kind === 'file_rename') return renameUserFile(record.to, basename(record.from), home)
  return moveUserFile(record.to, dirname(record.from), home)
}

export function deleteUserFile(target: string, home = homedir()): void {
  if (!isSafeUserPath(target, home)) throw new Error('That file is outside your user folders.')
  const st = statSync(target)
  if (!st.isFile()) throw new Error('DOIT only deletes files, not folders.')
  unlinkSync(target)
}

export function zipFolder(folder: string, zipName: string, home = homedir()): Promise<string> {
  if (!isSafeUserPath(folder, home) || !existsSync(folder)) {
    return Promise.reject(new Error('That folder is not available.'))
  }
  const dest = join(dirname(folder), zipName)
  if (!isSafeUserPath(dest, home)) return Promise.reject(new Error('That zip path is outside your user folders.'))
  if (existsSync(dest)) return Promise.reject(new Error('That zip file already exists.'))
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path ${JSON.stringify(join(folder, '*'))} -DestinationPath ${JSON.stringify(dest)} -Force`
      ],
      { windowsHide: true }
    )
    let err = ''
    child.stderr.on('data', (chunk) => {
      err += String(chunk)
    })
    child.on('exit', (code) => {
      if (code === 0 && existsSync(dest)) resolvePromise(dest)
      else reject(new Error(err.trim() || 'Could not create the zip file.'))
    })
    child.on('error', (error) => reject(error))
  })
}

export class JsonFileStore<T> {
  constructor(
    private filePath: string,
    private fallback: T
  ) {}

  load(): T {
    try {
      if (!existsSync(this.filePath)) return structuredClone(this.fallback)
      return { ...this.fallback, ...(JSON.parse(readFileSync(this.filePath, 'utf-8')) as T) }
    } catch {
      return structuredClone(this.fallback)
    }
  }

  save(value: T): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(value, null, 2), 'utf-8')
  }
}

export function profileSummary(profile: CompanionProfile): string {
  const lines = [
    profile.name && `Name: ${profile.name}`,
    profile.email && `Email: ${profile.email}`,
    profile.phone && `Phone: ${profile.phone}`,
    profile.city && `City: ${profile.city}`,
    profile.college && `College: ${profile.college}`,
    profile.resumePath && `Resume: ${profile.resumePath}`
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : 'No profile details saved yet. Add them in Settings.'
}

export function profileFillInstruction(profile: CompanionProfile): string {
  return [
    'Fill the form on the current screen with these saved details.',
    profileSummary(profile),
    'Skip password, OTP, PIN, and payment fields.',
    'Do not submit or send the form. Stop after filling and ask if anything is missing.'
  ].join('\n')
}
