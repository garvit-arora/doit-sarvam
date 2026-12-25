# DOIT Architecture

**Developed by Genome Labs** · **Sarvam Year-End Hackathon — Stop Procrastinating**

## Design Principles

- **Tray-first, voice-first OS companion** — no chatbot UI, no message bubbles, no giant startup dashboard.
- **Sarvam-native AI routing** — `sarvam-105b` (`/v2/chat/completions`), `sarvam-105b-conversations`, `saaras:v4`, `bulbul:v4-flash`, and `sarvam-vision`.
- **Hybrid execution router** — `direct-api` → `browser-mcp` (Playwright MCP) → `os-accessibility` → `freefall-vision`.
- **Developer-managed provisioning** — raw `SARVAM_API_KEY` stays strictly in `.env` (dev) or `apps/gateway/` (distributed builds). Never embedded in the Electron renderer or installer.

## Third-Party Attribution

- **Freefall** (`third-party/freefall`): MIT License, Copyright (c) 2026 Freefall contributors — `https://github.com/walidboulanouar/freefall`. Used for computer-use MCP integration (`freefall_observe`, `freefall_run_task`, `freefall_task_status`, `freefall_tasks`, `freefall_act`, `freefall_decide`, `freefall_point`, `freefall_stop`, `freefall_set_mode`) and website base stylesheet.
- **OpenClaw**: referenced for responsibility planning patterns.
- **Playwright MCP**: referenced for structured browser automation routing.
