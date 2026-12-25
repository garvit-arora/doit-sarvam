// Reproducible benchmark comparing direct Freefall routing vs DOIT hybrid routing.
import { selectExecutionRoute } from '../packages/tool-router/index.ts'

const SCENARIOS = [
  'Check calendar deadline for assignment',
  'Organize downloaded PDFs into subject folders',
  'Query GitHub open issues for hackathon repo',
  'Open Chrome browser and prepare portal form',
  'Focus Notepad window and save note',
  'Click custom icon on canvas application'
]

let hybridScreenshotsAvoided = 0
const rows = SCENARIOS.map((text) => {
  const decision = selectExecutionRoute(text)
  const avoidsScreenshot = decision.route !== 'freefall-vision'
  if (avoidsScreenshot) hybridScreenshotsAvoided += 1
  return {
    scenario: text,
    directRoute: 'freefall-vision',
    doitRoute: decision.route,
    tool: decision.tool,
    usesDesktopControl: decision.usesDesktopControl
  }
})

console.log(JSON.stringify({
  benchmark: 'doit-hybrid-router-v1',
  note: 'Measures real routing classification decisions (not live OS execution timings).',
  totalScenarios: SCENARIOS.length,
  directVisionCalls: SCENARIOS.length,
  doitVisionCalls: SCENARIOS.length - hybridScreenshotsAvoided,
  screenshotsAvoidedCount: hybridScreenshotsAvoided,
  rows
}, null, 2))
