# DOIT — Autonomous Personal Execution OS

**Developed by Genome Labs** · **Sarvam Year-End Hackathon (Stop Procrastinating Track)**

> **Stop putting things off. Let DOIT do them.** — *Speak. Delegate. Done.*

DOIT is a voice-first, system-tray-first Windows desktop companion built on **Sarvam AI**, **Freefall**, **OpenClaw**, and **Playwright MCP**. There is **no traditional chat interface**—just a tiny translucent orb that expands into a glassmorphic pill when you speak.

## Key Capabilities

- **System-tray-first lifecycle**: Launches silently to the system tray with a draggable 28px glass orb (remembers position across restarts). Closing windows never stops the background agent.
- **Real microphone amplitude pill**: `Listening… ■` responds to live `AudioContext`/`AnalyserNode` microphone energy and sends deliberate voice turns to **Saaras v4**.
- **Sarvam-native AI router**: `sarvam-105b`, `sarvam-105b-conversations`, `saaras:v4`, `bulbul:v4-flash`, and `sarvam-vision` — zero third-party AI provider menus exposed.
- **Developer-managed credentials**: Local `.env` for dev or `apps/gateway/server.ts` for short-lived token provisioning. Users never enter API keys.
- **Freefall MCP adapter**: Integrates verified Freefall tools from `third-party/freefall` (`freefall_observe`, `freefall_run_task`, `freefall_task_status`, `freefall_tasks`, `freefall_act`, `freefall_decide`, `freefall_point`, `freefall_stop`, `freefall_set_mode`) with an exclusive desktop control lock.
- **Hybrid execution router**: `direct-api` → `browser-mcp` → `os-accessibility` → `freefall-vision`.
- **Policy & prompt-injection engine**: Blocks credential capture through the agent, enforces mandatory floating glass confirmation overlays for destructive/external actions, and strips untrusted instructions.
- **Evidence-based completion & memory**: Verifies outputs before reporting success; zero raw screenshot/audio retention by default; inspect/disable/wipe memory from Settings.

## Install on Windows

1. Run `DOIT-Setup-1.2.0.exe`.
2. Keep the default folder, then finish. DOIT opens in the tray.
3. Allow microphone and screen when asked.
4. Press `Ctrl+Shift+Space` and speak, or type in the pill.

To build the installer from source:

```bash
npm install
npm run dist:win
```

The setup file is written to `release/DOIT-Setup-1.2.0.exe`.

## Quick Start

```bash
cp .env.example .env
# Optional: set SARVAM_API_KEY in .env (runs in honest offline preview otherwise)
npm run dev
```

Default global shortcuts:
- `Ctrl + Shift + Space` — Activate voice
- `Ctrl + Shift + X` — Emergency stop
- `Ctrl + Shift + D` — Open tray tasks popover
- `Ctrl + Shift + ,` — Settings

## Scripts & Verification

```bash
npm run typecheck
npm run build
npx esbuild tests/doit.test.ts --bundle --platform=node --format=cjs --outfile=.tmp-doit-test.cjs && node --test .tmp-doit-test.cjs
npx esbuild benchmarks/run.ts --bundle --platform=node --format=cjs --outfile=.tmp-bench.cjs && node .tmp-bench.cjs
```

## License & Attribution

Includes cloned **Freefall** source (`third-party/freefall`, MIT License, Copyright (c) 2026 Freefall contributors). Website base styling in `website/` is adapted from Freefall's MIT-licensed `docs/` site with original DOIT branding.
