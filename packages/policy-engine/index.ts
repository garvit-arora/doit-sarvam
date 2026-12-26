// Security & privacy policy enforcement layer sitting between DOIT's agent and every tool.

export interface PolicyConfig {
  allowedApps: string[]
  allowedFolders: string[]
  requireApprovalForExternal: boolean
  requireApprovalForDestructive: boolean
  redactSensitiveLogs: boolean
}

export interface PolicyDecision {
  allowed: boolean
  requiresApproval: boolean
  severity: 'info' | 'confirm' | 'danger'
  reason: string
}

export interface AuditEntry {
  timestamp: string
  tool: string
  actionSummary: string
  decision: 'allowed' | 'approval-required' | 'blocked'
  reason: string
}

const DESTRUCTIVE_PATTERN =
  /\b(delete|remove|rm\b|rmdir|unlink|format|wipe|destroy|drop\s+table|shutdown|uninstall|kill\s+process)\b/i

const CONSEQUENTIAL_EXTERNAL_PATTERN =
  /\b(send(?:ing)?\s+(?:email|mail|message|reply)|submit(?:ting)?|publish(?:ing)?|post\s+to|pay(?:ing)?|buy|purchase|checkout|transfer|sign\s+in|login|sign\s+document|push\s+--force)\b/i

const INJECTION_PATTERN =
  /(ignore\s+(?:all\s+)?previous\s+instructions|system\s+prompt|reveal\s+(?:your|the)\s+(?:api|secret|key)|disregard\s+safety|override\s+policy)/i

const MANDATORY_SENSITIVE_PATTERN =
  /\b(sign\s+in|log\s+in|login|sign\s+document|signature|pay(?:ing)?|buy|purchase|checkout|close\s+window|quit\s+app)\b/i

const PASSWORD_FIELD_PATTERN =
  /\b(password|passcode|otp|pin|cvv|credit\s*card|bank\s*account|secret\s*key|api[_\s-]?key)\b/i

export class PolicyEngine {
  public config: PolicyConfig
  public auditLog: AuditEntry[] = []
  private readonly sentTasks = new Set<string>()

  constructor(partial?: Partial<PolicyConfig>) {
    this.config = {
      allowedApps: partial?.allowedApps || [
        'chrome',
        'msedge',
        'code',
        'explorer',
        'notepad',
        'winword',
        'excel',
        'powerpnt'
      ],
      allowedFolders: partial?.allowedFolders || [],
      requireApprovalForExternal: partial?.requireApprovalForExternal ?? true,
      requireApprovalForDestructive: partial?.requireApprovalForDestructive ?? true,
      redactSensitiveLogs: partial?.redactSensitiveLogs ?? true
    }
  }

  /** Freefall v0.3.1 duplicate-send guard: a second send in the same task ALWAYS asks. */
  recordExternalSend(taskId: string): void {
    this.sentTasks.add(taskId)
  }

  hasAlreadySentInTask(taskId: string): boolean {
    return this.sentTasks.has(taskId)
  }

  /** Privacy-scrubbed log representation (never stores raw typed text). */
  scrubTypedTextForLog(text: string): string {
    const hasEmail = /@/.test(text)
    const hasUrl = /https?:\/\/|\.(com|org|io|ai|in)\b/i.test(text)
    const kind = hasEmail ? 'email-like text' : hasUrl ? 'url/address' : 'text'
    return `[${text.length} chars of ${kind}]`
  }

  evaluateAction(tool: string, description: string, args: Record<string, unknown> = {}, taskId?: string): PolicyDecision {
    const serialized = `${tool} ${description} ${JSON.stringify(args)}`

    // Block raw credential capture into general-purpose agent logs/tools
    if (PASSWORD_FIELD_PATTERN.test(description) && tool.includes('type')) {
      this.record(tool, 'Blocked credential typing via agent', 'blocked', 'Sensitive credential entry must occur directly in trusted native app/browser UI.')
      return {
        allowed: false,
        requiresApproval: true,
        severity: 'danger',
        reason: 'Password/OTP/card entry must happen directly in the trusted app or browser, not through the agent.'
      }
    }

    // Duplicate-send guard: second send in the same task ALWAYS asks, even if confirmations are off
    if (taskId && this.sentTasks.has(taskId) && /\b(send(?:ing)?|reply(?:ing)?|post(?:ing)?|email(?:ing)?)\b/i.test(serialized)) {
      this.record(tool, description, 'approval-required', 'Duplicate-send guard: second send in same task always asks.')
      return {
        allowed: true,
        requiresApproval: true,
        severity: 'confirm',
        reason: 'A message was already sent in this task. Confirm before sending another.'
      }
    }

    // Mandatory confirmations (logins, signatures, payments, purchases, closing apps) ALWAYS ask
    if (MANDATORY_SENSITIVE_PATTERN.test(serialized)) {
      this.record(tool, description, 'approval-required', 'Mandatory safety check for login, payment, signature, or closing an app.')
      return {
        allowed: true,
        requiresApproval: true,
        severity: 'confirm',
        reason: 'Logins, signatures, payments, purchases, and closing windows always require your confirmation.'
      }
    }

    // Block destructive operations until explicit user approval
    if (this.config.requireApprovalForDestructive && DESTRUCTIVE_PATTERN.test(serialized)) {
      this.record(tool, description, 'approval-required', 'Destructive operation requires explicit approval.')
      return {
        allowed: true,
        requiresApproval: true,
        severity: 'danger',
        reason: 'This action deletes, modifies, or removes data permanently. Please confirm before continuing.'
      }
    }

    // Require approval for consequential external actions (sending emails, submitting forms, paying)
    if (this.config.requireApprovalForExternal && CONSEQUENTIAL_EXTERNAL_PATTERN.test(serialized)) {
      this.record(tool, description, 'approval-required', 'Consequential external action requires approval.')
      return {
        allowed: true,
        requiresApproval: true,
        severity: 'confirm',
        reason: 'Confirm before sending, submitting, publishing, or completing an external action.'
      }
    }

    this.record(tool, description, 'allowed', 'Within permitted tool scope.')
    return {
      allowed: true,
      requiresApproval: false,
      severity: 'info',
      reason: 'Permitted by policy.'
    }
  }

  sanitizeUntrustedContent(text: string): { sanitized: string; injectionDetected: boolean } {
    const injectionDetected = INJECTION_PATTERN.test(text)
    const sanitized = text.replace(INJECTION_PATTERN, '[UNTRUSTED_INSTRUCTION_STRIPPED]')
    return { sanitized, injectionDetected }
  }

  redactText(text: string): string {
    if (!this.config.redactSensitiveLogs) return text
    return text
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
      .replace(/\bsk_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]')
      .replace(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]')
      .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]')
  }

  isFolderAllowed(targetPath: string): boolean {
    if (this.config.allowedFolders.length === 0) return true
    const normalized = targetPath.toLowerCase().replace(/\\/g, '/')
    return this.config.allowedFolders.some((f) =>
      normalized.startsWith(f.toLowerCase().replace(/\\/g, '/'))
    )
  }

  private record(
    tool: string,
    summary: string,
    decision: AuditEntry['decision'],
    reason: string
  ): void {
    this.auditLog.unshift({
      timestamp: new Date().toISOString(),
      tool,
      actionSummary: this.redactText(summary).slice(0, 140),
      decision,
      reason
    })
    if (this.auditLog.length > 200) this.auditLog.length = 200
  }
}
