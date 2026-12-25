// Evidence-based completion verification.
// DOIT never reports a task COMPLETED purely because an LLM believes it succeeded.

import { existsSync, statSync } from 'fs'
import type { EvidenceArtifact } from '../shared/types'

export function verifyFileExists(filePath: string, label = 'Output file'): EvidenceArtifact {
  try {
    if (filePath && existsSync(filePath)) {
      const stats = statSync(filePath)
      return {
        kind: 'file',
        label,
        value: `${filePath} (${Math.max(1, Math.round(stats.size / 1024))} KB)`,
        verified: stats.isFile() || stats.isDirectory(),
        timestamp: new Date().toISOString()
      }
    }
  } catch {
    // fall through
  }
  return {
    kind: 'file',
    label,
    value: filePath || '(missing path)',
    verified: false,
    timestamp: new Date().toISOString()
  }
}

export function verifyExternalIdentifier(
  kind: 'url' | 'event-id' | 'confirmation',
  label: string,
  value: string
): EvidenceArtifact {
  const valid =
    kind === 'url'
      ? /^https?:\/\/.+/i.test(value.trim())
      : value.trim().length >= 3
  return {
    kind,
    label,
    value: value.trim(),
    verified: valid,
    timestamp: new Date().toISOString()
  }
}

export function hasSufficientEvidence(artifacts: EvidenceArtifact[]): boolean {
  return artifacts.length > 0 && artifacts.every((a) => a.verified)
}
