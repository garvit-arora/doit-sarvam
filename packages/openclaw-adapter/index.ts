// OpenClaw-inspired responsibility interpreter & task dependency graph planner.
// Converts Hindi / English / Hinglish voice intents into structured DOIT task graphs.

import { PolicyEngine } from '../policy-engine'
import { SarvamProvider } from '../sarvam-provider'
import { selectExecutionRoute } from '../tool-router'
import { resolveAllowedAppName, resolveWindowsPathRequest } from '../freefall-adapter/winDesktop'
import type { ExecutionMode, TaskRecord, TaskStep } from '../shared/types'

export async function planResponsibility(
  intent: string,
  language: string,
  source: TaskRecord['source'],
  sarvam: SarvamProvider,
  policy: PolicyEngine,
  mode: ExecutionMode = 'drive'
): Promise<TaskRecord> {
  const sanitized = policy.sanitizeUntrustedContent(intent).sanitized.trim()
  const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const now = new Date().toISOString()

  interface PlannedStepSpec {
    title: string
    description: string
    dependsOnIndex?: number[]
    forceTool?: string
    forceRoute?: TaskStep['route']
    usesDesktopControl?: boolean
    args?: Record<string, unknown>
  }
  let modelCalls = 0
  let plannedStepSpecs: PlannedStepSpec[] | null = null

  // 1. Always match direct deterministic Windows OS actions FIRST so real tools
  // (win_start_menu, win_open_app, win_type_text, win_open_url, win_capture_screen)
  // execute in <40ms instead of being replaced by generic LLM text steps!
  const directSteps = buildDeterministicSteps(sanitized)
  if (directSteps.some((s) => Boolean(s.forceTool))) {
    plannedStepSpecs = directSteps
  }

  // 2. Use live Sarvam 105B Conversations for open-ended multi-step planning
  if (!plannedStepSpecs && sarvam.getConnectionState() === 'connected') {
    try {
      modelCalls += 1
      const res = await sarvam.chat(
        [
          {
            role: 'system',
            content:
              'You are DOIT, a concise personal execution OS planner. Break the user responsibility (English, Hindi, or Hinglish) into 2-4 concrete executable steps. Return ONLY JSON: { "steps": [{ "title": string, "description": string, "dependsOnIndex": number[] }] }.'
          },
          { role: 'user', content: sanitized }
        ],
        { fast: true, temperature: 0.15, maxTokens: 512 }
      )
      const jsonMatch = res.content.match(/\{[\s\S]*\}/)
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { steps?: PlannedStepSpec[] }
        if (Array.isArray(parsed.steps) && parsed.steps.length > 0) {
          plannedStepSpecs = parsed.steps.slice(0, 6)
        }
      }
    } catch {
      plannedStepSpecs = null
    }
  }

  if (!plannedStepSpecs) {
    plannedStepSpecs = directSteps
  }

  const steps: TaskStep[] = plannedStepSpecs.map((spec, idx) => {
    const stepId = `step_${idx + 1}`
    const routeDecision = selectExecutionRoute(`${spec.title} ${spec.description}`)
    const policyDecision = policy.evaluateAction(routeDecision.tool, `${spec.title}: ${spec.description}`)
    const dependencies = (spec.dependsOnIndex || [])
      .filter((i) => i >= 0 && i < idx)
      .map((i) => `step_${i + 1}`)
    if (dependencies.length === 0 && idx > 0) {
      dependencies.push(`step_${idx}`)
    }

    return {
      id: stepId,
      title: spec.title,
      description: spec.description,
      route: spec.forceRoute || routeDecision.route,
      tool: spec.forceTool || routeDecision.tool,
      args: { intent: sanitized, step: spec.title, ...(spec.args || {}) },
      dependencies,
      requiresApproval: policyDecision.requiresApproval,
      approvalReason: policyDecision.requiresApproval ? policyDecision.reason : undefined,
      usesDesktopControl: spec.usesDesktopControl ?? routeDecision.usesDesktopControl,
      status: 'PLANNED',
      retries: 0,
      maxRetries: 1
    }
  })

  return {
    id: taskId,
    intent: sanitized,
    mode,
    language,
    source,
    status: 'PLANNED',
    priority: /\b(urgent|deadline|asap|today|abhi|jaldi)\b/i.test(sanitized) ? 'high' : 'normal',
    createdAt: now,
    updatedAt: now,
    steps,
    evidence: [],
    routeHistory: [],
    metrics: {
      modelCalls,
      screenshots: 0,
      durationMs: 0,
      interventions: 0
    }
  }
}

export function resolveWebsiteRequest(intent: string): URL | null {
  const target = intent.trim()
    .replace(/^(?:please\s+)?(?:open|launch|go\s+to|visit)\s+(?:the\s+)?(?:website\s+(?:of|for)\s+)?/i, '')
    .replace(/\s+(?:website|please|kholo|khol\s+do)$/i, '')
  if (/^scribd$/i.test(target)) return new URL('https://www.scribd.com/')
  if (/\s/.test(target)) return null
  if (/^https?:\/\//i.test(target)) return URL.canParse(target) ? new URL(target) : null
  if (!/^(?:[\w-]+\.)+(?:com|org|net|edu|gov|io|in|co)(?::\d+)?(?:[/?#].*)?$/i.test(target)) return null
  const address = 'https://' + target
  return URL.canParse(address) ? new URL(address) : null
}

function stripRequestOpening(intent: string): string {
  return intent.trim().replace(/^(?:hey(?:\s+doit)?[,\s]+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/i, '')
}

export function resolveWebSearchQuery(intent: string): string | null {
  const request = stripRequestOpening(intent)
  const match = request.match(/^(?:(search(?:\s+(?:the web|the internet|online|google))?(?:\s+for)?|google|look up)|(find(?:\s+me)?|show me|give me|get me|recommend))\s+(.+)$/i)
  if (!match || /\b(?:on|in)\s+(?:this (?:page|tab|window)|(?:(?:my|the) )?(?:pc|computer|downloads|documents|desktop)(?: folder)?)\b/i.test(request)) return null
  const explicitlyOnline = /\b(?:online|on the (?:web|internet)|on google)\b/i.test(request)
  if (!explicitlyOnline && /^\s*(?:(?:a|the|my)\s+)?(?:file|folder)\b/i.test(match[3])) return null
  const query = match[3].replace(/\s+(?:online|on the (?:web|internet)|on google|please)[.!?]*$/i, '').trim()
  if (match[2] && !explicitlyOnline && !/\b(?:notes|study material|tutorials?|resources|pdfs?)\b/i.test(query)) return null
  return query || null
}

export function resolveEmailDraftRequest(intent: string): string | null {
  const request = stripRequestOpening(intent)
  const match = request.match(/^(?:write|compose|draft)\s+(?:(?:me|an?|the)\s+)*(?:e-?mail|mail)\b(.*)$/i)
  return match ? match[1].trim() : null
}

function buildDeterministicSteps(intent: string): Array<{
  title: string
  description: string
  dependsOnIndex?: number[]
  forceTool?: string
  forceRoute?: TaskStep['route']
  usesDesktopControl?: boolean
  args?: Record<string, unknown>
}> {
  const lower = intent.toLowerCase().trim()
  const website = resolveWebsiteRequest(intent)
  if (website) {
    return [{
      title: 'Open ' + website.hostname,
      description: 'Open the website in the default browser.',
      forceRoute: 'browser-mcp',
      forceTool: 'win_open_url',
      usesDesktopControl: false,
      args: { url: website.href }
    }]
  }
  const draft = resolveEmailDraftRequest(intent)
  if (draft !== null) {
    return [{
      title: 'Draft email',
      description: 'Prepare an email for the user to review.',
      forceRoute: 'direct-api',
      forceTool: 'win_compose_email',
      usesDesktopControl: false,
      args: { brief: draft }
    }]
  }
  const searchQuery = resolveWebSearchQuery(intent)
  if (searchQuery) {
    return [{
      title: 'Search the web',
      description: 'Open web search results in the default browser.',
      forceRoute: 'browser-mcp',
      forceTool: 'win_open_url',
      usesDesktopControl: false,
      args: { url: 'https://www.google.com/search?q=' + encodeURIComponent(searchQuery), webSearch: true }
    }]
  }

  // "Open the mail" must launch a real inbox. Do this before generic mail routing,
  // which previously planned stub API steps and reported Done without opening anything.
  const wantsComposeMail = /\b(write|compose|draft|send|reply)\b/.test(lower)
  const openMailRequest =
    /\b(?:open|launch|show|check|go\s+to)\s+(?:up\s+)?(?:my\s+|the\s+)?(?:gmail|outlook|inbox|e-?mails?|mails?)\b/i.test(
      lower
    ) ||
    /\b(?:gmail|outlook|inbox|e-?mails?|mails?)\s+(?:kholo|khol\s+do|chalu\s+karo|on\s+karo)\b/i.test(lower)
  if (openMailRequest && !wantsComposeMail) {
    if (/\boutlook\b/.test(lower)) {
      return [
        {
          title: 'Open Outlook',
          description: 'Launch and focus Outlook on Windows.',
          forceRoute: 'os-accessibility',
          forceTool: 'win_open_app',
          usesDesktopControl: true,
          args: { appName: 'outlook' }
        }
      ]
    }
    return [
      {
        title: 'Open Gmail',
        description: 'Open Gmail in the default browser.',
        forceRoute: 'browser-mcp',
        forceTool: 'win_open_url',
        usesDesktopControl: false,
        args: { url: 'https://mail.google.com' }
      }
    ]
  }

  // Route complex autonomous workflows (email, job applications, LinkedIn/recruiter outreach, resume-based tasks)
  // straight to the Brain-powered visual loop (plan + persistent working memory scratchpad + micro-batching).
  if (
    /\b(write|compose|draft|send|reply)\b.*\b(email|mail|gmail)\b|\b(email|mail|gmail)\b.*\b(write|compose|draft|send|reply)\b|\bmail\s+\w+/i.test(
      lower
    ) ||
    /\b(apply\s+(?:to|for)|find\s+jobs|job\s+applications?|linkedin|recruiter|resume|cv|message\s+(?:people|recruiters|hr))\b/i.test(
      lower
    )
  ) {
    return [
      {
        title: `Plan & execute: "${intent.slice(0, 30)}"`,
        description: `Use DOIT Brain (plan + working memory + visual execution) for: ${intent}`,
        forceRoute: 'freefall-vision',
        forceTool: 'vision_loop',
        usesDesktopControl: true
      }
    ]
  }

  // Skydive-style visual guidance ("show me where...", "circle the...", "point to...", "highlight...")
  if (/\b(show\s+me\s+where|point\s+to|circle\s+(?:the\s+)?|highlight\s+(?:the\s+)?|draw\s+(?:an?\s+)?(?:arrow|circle))\b/i.test(lower)) {
    return [
      {
        title: `Highlight on screen: "${intent.slice(0, 26)}"`,
        description: `Inspect the live screen and draw an annotation arrow/circle without clicking for: ${intent}`,
        forceRoute: 'freefall-vision',
        forceTool: 'vision_loop',
        usesDesktopControl: false,
        args: { guideOnly: true }
      }
    ]
  }

  // On-page visual interactions ("play the first video", "click the 2nd link", "open this video", "scroll down")
  // MUST inspect the current screen and click the real element — NEVER search YouTube for "first video"!
  if (
    /\b(first|second|third|fourth|1st|2nd|3rd|4th|top|next|previous|this|that|last)\s+(video|result|link|item|email|mail|message|tab|button|post|reel|short|song|track)\b/i.test(
      lower
    ) ||
    /\b(on\s+(?:my|this|the)\s+(?:page|screen|tab)|click\s+(?:on\s+)?|press\s+(?:the\s+)?|select\s+(?:the\s+)?|fill\s+(?:out\s+)?(?:the\s+)?form)\b/i.test(
      lower
    )
  ) {
    return [
      {
        title: `Act on screen: "${intent.slice(0, 28)}"`,
        description: `Look at the current screen and perform: ${intent}`,
        forceRoute: 'freefall-vision',
        forceTool: 'vision_loop',
        usesDesktopControl: true
      }
    ]
  }

  // Real YouTube search ONLY when user explicitly mentions YouTube + a specific query (not "first video")
  const ytSearch = intent.match(/(?:youtube\s+(?:and\s+)?(?:search(?:\s+for)?|play)|play\s+(.+?)\s+on\s+youtube)(?:\s+(.+))?$/i)
  if (ytSearch && /\byoutube\b/i.test(intent)) {
    const query = (ytSearch[1] || ytSearch[2] || '').trim()
    if (query && !/^(the\s+)?(first|second|third|1st|2nd|3rd|top|this|that)\s+video$/i.test(query)) {
      return [
        {
          title: `Search YouTube: "${query.slice(0, 28)}"`,
          description: `Open YouTube search results for ${query}.`,
          forceRoute: 'browser-mcp',
          forceTool: 'win_open_url',
          usesDesktopControl: false,
          args: { url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}` }
        }
      ]
    }
  }

  // Ultra-fast "open notepad and write <prompt>" — launches Notepad AND drafts via Sarvam 105B IN PARALLEL, then pastes in ~18ms!
  const notepadAi = intent.match(/(?:open|launch|start)\s+notepad\s+(?:and|then)\s+(?:write|draft|compose|create)\s+(.+)$/i)
  if (notepadAi) {
    const prompt = notepadAi[1].trim()
    return [
      {
        title: `Write "${prompt.slice(0, 26)}" in Notepad`,
        description: `Launch Notepad and draft via Sarvam in parallel, then paste instantly.`,
        forceRoute: 'os-accessibility',
        forceTool: 'win_ai_type',
        usesDesktopControl: true,
        args: { prompt, targetApp: 'notepad', launchApp: 'notepad' }
      }
    ]
  }

  // Ultra-fast "write a prompt / essay / paragraph / code about <topic>" directly into the currently focused AI box or editor (~180ms total!)
  const activeAiDraft = intent.match(
    /^(?:write|draft|compose|generate)\s+(?:me\s+)?(?:a\s+|an\s+)?(prompt|paragraph|essay|note|story|poem|message|reply|summary|bio|cover\s+letter|code|script|post|tweet)\s+(?:for|about|on|to)\s+(.+)$/i
  )
  if (activeAiDraft) {
    const prompt = intent.trim()
    return [
      {
        title: `Draft ${activeAiDraft[1]} instantly`,
        description: `Draft via Sarvam 105B and paste directly into the focused input box.`,
        forceRoute: 'os-accessibility',
        forceTool: 'win_ai_type',
        usesDesktopControl: true,
        args: { prompt, targetApp: '' }
      }
    ]
  }

  // Real Windows Start menu command (English + Hinglish)
  if (/\bstart\s*menu\b|\bopen\s+start\b|\bstart\s+kholo\b/.test(lower)) {
    return [
      {
        title: 'Open Windows Start menu',
        description: 'Send Ctrl+Esc to open the real Windows Start menu.',
        forceRoute: 'os-accessibility',
        forceTool: 'win_start_menu',
        usesDesktopControl: true
      }
    ]
  }

  // Real screenshot / screen observation
  if (/\b(screenshot|observe\s+screen|see\s+my\s+screen|capture\s+screen|screen\s+dekho|on\s+my\s+screen|analyze\s+screen|analyse\s+screen|what'?s\s+on\s+screen)\b/.test(lower)) {
    return [
      {
        title: 'Observe active screen',
        description: 'Capture the primary Windows display for visual understanding.',
        forceRoute: 'freefall-vision',
        forceTool: 'win_capture_screen',
        usesDesktopControl: false
      }
    ]
  }

  // Clean trailing punctuation (?, !, .) so natural speech like "Hey, can you open my Chrome?" matches cleanly!
  const cleanedIntent = intent.trim().replace(/[?!.]+$/g, '').trim()

  const requestedPath = resolveWindowsPathRequest(cleanedIntent)
  if (requestedPath) {
    return [
      {
        title: `Open ${requestedPath.split('\\').pop() || 'folder'}`,
        description: `Open ${requestedPath} in Windows.`,
        forceRoute: 'os-accessibility',
        forceTool: 'win_open_path',
        usesDesktopControl: true,
        args: { path: requestedPath, label: requestedPath }
      }
    ]
  }

  // Real "open/launch/start/switch to (my|the)? <app> [and type <text>]" workflow (English + Hindi/Hinglish)
  const isAppLaunchVerb =
    /\b(open|launch|start|run|switch\s+to|bring\s+up|focus|kholo|khol\s+do|chalu\s+karo|on\s+karo)\b/i.test(
      cleanedIntent
    )
  const detectedApp = isAppLaunchVerb ? resolveAllowedAppName(cleanedIntent) : null
  if (detectedApp) {
    const typeAfter = cleanedIntent.match(/\b(?:and|then)\s+(?:type|write)\s+(.+)$/i)
    const complexAfter =
      !typeAfter &&
      /\b(?:and|then)\s+(?!please\b|for\s+me\b|now\b|fast\b|quickly\b).{4,}/i.test(cleanedIntent)

    const steps: Array<{
      title: string
      description: string
      forceTool?: string
      forceRoute?: TaskStep['route']
      usesDesktopControl?: boolean
      args?: Record<string, unknown>
    }> = [
      {
        title: `Open ${detectedApp}`,
        description: `Launch and focus ${detectedApp} on Windows.`,
        forceRoute: 'os-accessibility',
        forceTool: 'win_open_app',
        usesDesktopControl: true,
        args: { appName: detectedApp }
      }
    ]
    if (typeAfter) {
      const textToType = typeAfter[1].trim().replace(/^["']|["']$/g, '')
      steps.push({
        title: `Type "${textToType.slice(0, 32)}"`,
        description: `Type text into ${detectedApp}.`,
        forceRoute: 'os-accessibility',
        forceTool: 'win_type_text',
        usesDesktopControl: true,
        args: { text: textToType, delayBeforeMs: 1100 }
      })
    } else if (complexAfter) {
      steps.push({
        title: `Execute: "${cleanedIntent.slice(0, 30)}"`,
        description: `Use DOIT Brain visual control after opening ${detectedApp}: ${cleanedIntent}`,
        forceRoute: 'freefall-vision',
        forceTool: 'vision_loop',
        usesDesktopControl: true
      })
    }
    return steps
  }

  // Real "type <text>" / "write <text>" -> instant ~18ms clipboard paste into active window (0 LLM delay!)
  const typeMatch = intent.match(/^(?:type|write)\s+(.+)$/i)
  if (typeMatch) {
    const text = typeMatch[1].trim().replace(/^["']|["']$/g, '')
    return [
      {
        title: `Type "${text.slice(0, 32)}"`,
        description: 'Instantly paste text into the focused Windows window.',
        forceRoute: 'os-accessibility',
        forceTool: 'win_type_text',
        usesDesktopControl: true,
        args: { text }
      }
    ]
  }

  // Real open URL / YouTube
  if (/\byoutube\b/.test(lower)) {
    return [
      {
        title: 'Open YouTube',
        description: 'Open YouTube in the default browser.',
        forceRoute: 'browser-mcp',
        forceTool: 'win_open_url',
        usesDesktopControl: false,
        args: { url: 'https://www.youtube.com' }
      }
    ]
  }

  if (/\b(assignment|deadline|college|submission|homework|notice)\b/.test(lower)) {
    return [
      {
        title: 'Scan folders & calendar deadlines',
        description: 'Check Calendar API and selected local folders for assignment notice and due date.'
      },
      {
        title: 'Prepare submission folder & draft',
        description: 'Organize relevant documents into a verified submission folder.'
      },
      {
        title: 'Open portal & confirm upload',
        description: 'Open browser portal and confirm before submitting the assignment.'
      }
    ]
  }

  if (/\b(email|mail|reply|send|gmail|inbox)\b/.test(lower)) {
    return [
      {
        title: `Handle mail: "${intent.slice(0, 28)}"`,
        description: `Use visual desktop control for: ${intent}`,
        forceRoute: 'freefall-vision',
        forceTool: 'vision_loop',
        usesDesktopControl: true
      }
    ]
  }

  if (/\b(organize|sort|clean|downloads|folder|file)\b/.test(lower)) {
    return [
      {
        title: 'Scan target folder',
        description: 'List files inside the authorized folder.'
      },
      {
        title: 'Group files by category',
        description: 'Organize files into structured destination folders.'
      },
      {
        title: 'Verify final file paths',
        description: 'Confirm organized files exist on disk.'
      }
    ]
  }

  if (/\b(github|issue|pr|pull request|repo)\b/.test(lower)) {
    return [
      {
        title: 'Query GitHub repository',
        description: 'Fetch matching issues or pull requests via GitHub MCP.'
      },
      {
        title: 'Prepare update summary',
        description: 'Draft issue update or comment for confirmation.'
      }
    ]
  }

  return [
    {
      title: 'Observe active context',
      description: 'Inspect structured context before falling back to Freefall screen observation.'
    },
    {
      title: 'Execute requested action',
      description: `Carry out task: ${intent}`
    },
    {
      title: 'Verify completion evidence',
      description: 'Independently check output state before reporting completion.'
    }
  ]
}
