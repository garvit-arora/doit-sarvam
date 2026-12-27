# DOIT — Complete AI Agent Handoff & Engineering Reference

Copy this entire document into another coding agent before changing DOIT. It records the product, every source file, the current features, and the hard rules that must not be broken.

Last updated: 27 December 2026, after the companion-feature work (routines, clipboard, screen read, undo, history, wake word, barge-in, language lock, quiet mode, dictation, file jobs, window control, screenshots, profile fill, and the working checklist).

---

## 0. Absolute UI lock — read this first

**Do not change the UI, colors, layout, fonts, glass style, overlay shape, buddy art, tray look, settings look, website look, or any other visual detail without the owner's explicit permission. At any cost.**

This includes:

- Colors, opacity, blur, shadows, borders, radius, spacing, type size
- Moving the text box, reply card, checklist, or overlay
- Adding tool bubbles, a centered chat window, a dashboard, or extra chrome
- Restyling Settings, tray, onboarding, website, privacy page, logo, or icons
- Changing Pokemon buddy art, Pokeball dock, waveform placement, or dark glass

If a feature needs a control, put the behavior in Settings or in a voice/typed command. Do not restyle the product to make room for it.

If a visual change seems required, stop and ask. Do not "improve" the look.

---

## 1. Project identity and links

- **Product:** DOIT. User-facing UI, window titles, installer names, tray labels, and marketing copy stay branded **DOIT**.
- **App publisher in the Windows package:** Genome Labs
- **Landing page brand in the footer:** Bugg Off. Do not silently rewrite one brand into the other.
- **Hackathon track:** Sarvam Year-End Hackathon, **Beta Testers**
- **Workspace:** `D:\Sarvam` on Windows 11
- **GitHub:** `https://github.com/garvit-arora/doit-sarvam` (branch `main`)
- **Latest pushed release:** `v1.4.0`
- **Website:** `https://doit-sarvam.vercel.app`
- **Privacy page:** `https://doit-sarvam.vercel.app/privacy`
- **Gateway:** `https://doit-gateway.onrender.com`
- **Installer:** `DOIT-Setup-1.4.0.exe`
- **Local Store package (unsigned, not necessarily committed):** `D:\Sarvam\release\DOIT-Store-1.4.0.msix`

Microsoft Store identity, if packaging again:

- Package/Identity/Name: `GenomeLabs.DOIT`
- Package/Identity/Publisher: `CN=52CBE8DE-3585-474A-9288-056F3839A5F2`
- Package/Properties/PublisherDisplayName: `Genome Labs`

Do not mention third-party product names in user-facing UI, website copy, or GitHub marketing text.

---

## 2. What DOIT does

DOIT is a Windows overlay you talk to in English, Hindi, or Hinglish. It listens, answers, and can do work on the real PC: open apps, click, type, fill forms, and carry a task across windows.

There is no big chat window. A small control stays on an edge of the screen. The reply card stays bottom-right until the user closes it. Continuous listening stays open until the user presses Stop.

The user does not paste an API key. The installer talks to the Genome Labs gateway. Local `.env` keys are for development only.

---

## 3. Tech stack

- Desktop: Electron **37.10.3+**, electron-vite 3.1.0, React 19, TypeScript 5.8, Tailwind CSS 4, Vite 6
- Voice STT: Saaras v4, 16 kHz mono WAV, `language_code=unknown`, codemix, keyterms
- Chat: Sarvam 105B conversations
- TTS: default `bulbul:v4-flash`, speaker `shubh_enhi_companion`, HTTP stream of linear16 PCM at 24000 Hz, `enable_preprocessing` false, pace 1.08. REST fallback uses `text` + `language_code`. v3 fallback speaker is `shubh`.
- Vision: Azure `gpt-6.2-sol` exclusive unless `VISION_ALLOW_FALLBACK=true`
- Desktop control: one warm PowerShell Win32 worker over stdin/stdout JSON lines
- Website: Vite + React JSX in `website/`. No TypeScript on the landing page.
- Gateway: `apps/gateway`, holds master keys, never ships them in the installer

---

## 4. Current features

### Core overlay and voice

- Speak or type a task
- English, Hindi, Hinglish
- Continuous listening until Stop
- Live transcript chip while listening
- Mic button becomes Stop while a session is open
- Listening animation stays visible during continuous chat
- Dock to ball / hide to edge
- Tray icon and tray popover
- Replies stay until the user closes them
- Spoken replies, with a toggle
- Ask card when a detail is missing
- Approval before send, submit, pay, buy, delete
- Password and OTP typing blocked
- Emergency stop: `Ctrl+Shift+X`
- Mouse move pauses desktop work
- Modes: Do the work, Show me, Plan only, APIs only
- Start with Windows
- Local memory, clearable
- Per-app notes
- Mic picker, display picker, cursor speed, halo color
- First-launch onboarding: access, sample form fill, optional start with Windows
- Instant commands: scroll, tabs, copy, paste, undo, zoom, and similar
- Brain routing: chat, desktop action, or ask the user
- Conversation memory for follow-ups
- Honest completion: never claim a desktop action succeeded unless it did

### Companion features added after v1.4.0 (local, not necessarily committed)

These must keep working. Do not stub them.

1. **Routines.** After a completed multi-step task, DOIT asks "Save this as a routine?" The user can also say `save this as a routine` or `list routines`. Later, saying the saved task runs `replayIntent`. Seeded skills without `replayIntent` must not hijack commands.
2. **Clipboard helper.** `summarize this`, `translate this to Hindi`, `translate this to English`, `rewrite this shorter`, `paste a reply`. If the clipboard is empty, DOIT copies the current selection first.
3. **Read this window.** `read this window`, `what does this error say`, `explain this form`, `screen padho`. Needs screen consent and vision. It reads. It does not click.
4. **Undo last action.** `undo last action` reverses the last file rename/move or deletes the last screenshot. Otherwise it sends Ctrl+Z.
5. **Task history.** `what did you just do`, or `Ctrl+Shift+D`. Tray popover lists recent tasks.
6. **Wake word.** Settings: Listen for Hey DOIT. Saying Hey DOIT starts a session. `Ctrl+Shift+Space` still works. One mic stream only.
7. **Barge-in.** Talking over a spoken reply stops speech and starts listening. Current barge hold is 160 ms. Keep the TTS echo shield.
8. **Language lock.** Settings: Auto / English / Hindi. Voice: `always reply in Hindi`, `always reply in English`, `match my language`.
9. **Quiet mode.** Settings toggle, or say `quiet mode` / `speak answers`. Quiet mode listens and works, and does not speak replies.
10. **Dictation.** `start dictation` types later speech into the focused window. `stop dictation` ends it. Password/OTP speech is refused.
11. **File jobs.** `list downloads`, `find file X`, `sort downloads`, `rename A to B`, `move A to documents`, `zip downloads`, `delete file X`. Delete asks first. Paths must stay inside the user home folder. Folders are not deleted.
12. **Window control.** `put this window left/right`, `put this on the left/right`, `maximize`, `minimize`, `restore`, `close this window`, `minimize everything else`, `switch to notepad`. Close asks first.
13. **Screenshot and snip.** `take a screenshot`, `capture this window`. Saves to `Pictures\DOIT`. `copy text from this screen` reads visible text onto the clipboard.
14. **Profile fill.** Settings stores name, email, phone, city, college, resume path. `fill this form with my details` asks first, skips password/OTP/payment fields, and does not submit.
15. **Working checklist.** While a planned task runs, a short step list appears bottom-right. It must not move the text box to the middle.

### Settings that now exist

- Start with Windows
- Speak answers
- Quiet mode
- Listen for Hey DOIT
- Reply language
- How DOIT acts
- Microphone consent and device
- Screen capture and target display
- Cursor speed and halo color
- Chat / voice model pickers
- Profile fields
- Local memory
- App notes
- Shortcuts list

---

## 5. Overlay and UI rules that stay in force

- Text box stays on an edge, never in the middle
- Reply box stays pinned bottom-right
- Dark readable glass
- No Chrome / Screen / Notepad / Gmail / Start / All tools bubbles
- No centered chat window
- No giant startup dashboard
- Overlay windows skip the taskbar
- BrowserWindow background throttling stays off
- Closing the overlay does not quit the agent
- Custom pointer drag through `doit:moveOrbBy`. Do not use `-webkit-app-region: drag` at y=0
- Replies stay until the user closes them
- Keyboard shortcut labels keep their hyphens, for example `Ctrl+Shift+Space`

---

## 6. Voice, TTS, and listener rules

- Keep 16 kHz mono WAV and 450 ms pre-roll
- Keep `ctx.resume()` when creating the AudioContext
- Keep the TTS echo shield (`ttsPlayingUntilRef`)
- Keep one open mic stream. Capture may stay open for `voiceSessionActive` **or** `wakeWordEnabled`. Never open a second stream.
- Do not raise AdaptiveVad floors. Current defaults:
  - `startSnrRatio: 1.9`
  - `stopSnrRatio: 1.35`
  - `minEnergyFloor: 0.009`
  - `minSpeechMs: 120`
  - `endSilenceMs: 1500`
  - `longUtteranceMs: 1400`
  - `longEndSilenceMs: 2100`
  - `thinkingEndSilenceMs: 2700`
- Do not revert to MediaRecorder WebM slicing
- Continuous session must keep listening after the first reply
- Listening state must stay visible
- Mic button must be Stop while a session is open
- Dock to ball must work while listening
- `speakReplies` is synced to main through `doit:setSpeakReplies`
- Quiet mode sets `speakReplies` off and persists in `doit-prefs.json`
- Gateway TTS stream is `POST /v1/tts/stream` and pipes binary without buffering

---

## 7. Safety rules

- Microphone and screen access start only after the user allows them
- Never type passwords, OTPs, PINs, or payment secrets
- Ask before send, submit, pay, buy, delete, or close window
- `Ctrl+Shift+X` stops the current run and releases held keys
- File jobs stay inside the user home folder
- Profile fill never submits the form
- Do not use Gmail `?view=cm` shortcuts. Navigate like a person, then ask before Send
- Do not fake verified completions
- Dry-run, guide, and background modes must not pretend a real click happened
- Never print, log, or commit API keys, gateway secrets, or `.env`

---

## 8. Critical DOs

1. Keep Electron on 37.10.3 or newer.
2. Keep `WS_POPUP` (`0x80000000`) in `strip_frame`, and call it on ready-to-show, show, focus, and blur.
3. Keep `loadDotEnv(true)` on startup so `.env` overrides a stale shell `AZURE_OPENAI_API_KEY`.
4. Azure `gpt-6.2-sol` payload: omit `temperature`. Use `reasoning_effort: 'low'` and `max_completion_tokens: 1000`. Do not send `reasoning_effort: 'none'` or `'minimal'`.
5. Keep the temp-file PowerShell worker: write `doit-win-worker.ps1` and launch with `-File`.
6. Keep Per-Monitor DPI Awareness v2.
7. Keep password-manager blackout and policy guardrails.
8. Keep `after(() => shutdownWinWorker())` in tests.
9. After edits, always run typecheck, tests, and build.
10. Before tests, clear `DOIT_USE_GATEWAY` and `SARVAM_API_KEY` from the shell if they are set.
11. Windows PowerShell 5.1: chain with `;`, never `&&`.
12. Keep branding DOIT in the app.
13. Keep the current UI and colors unless the owner gives permission.

---

## 9. Critical DON'Ts

| Don't | Why |
|---|---|
| Change UI, colors, layout, or visual style without permission | Owner rule. Ask first. |
| Downgrade Electron to 35.x | White title bar on Windows 11 frameless windows |
| Add `DwmExtendFrameIntoClientArea({0,0,0,0})` | Transparent window becomes a solid black rectangle |
| Use `-webkit-app-region: drag` at y=0 | White caption strip |
| Launch the worker with `-EncodedCommand` | `spawn ENAMETOOLONG` |
| Put raw unescaped `\\` or `$env:` inside the worker template literal | Breaks TypeScript or PowerShell |
| Send `temperature: 0.1` to Azure `gpt-6.2-sol` | HTTP 400 |
| Raise `minEnergyFloor` or `startSnrRatio` | Misses normal laptop speech |
| Gate the mic on backend `isListening` | Tears down the stream between turns |
| Open a second mic stream | Breaks continuous listening |
| Re-add tool bubbles | Owner removed them |
| Move the text box to the middle | Owner rule |
| Auto-dismiss replies | Replies stay until closed |
| Fake `"Verified ..."` completions | Chrome once never opened while DOIT claimed success |
| Use Gmail `?view=cm` | Must navigate like a person |
| Escape `{ENTER}` / `{TAB}` as literal text | Types the token instead of pressing the key |
| Return a `BrowserWindow` from `ipcMain.handle` | Clone error |
| Call `Get-Process` inside the `EnumWindows` callback | Screenshot blackout becomes slow |
| Run `npm run build` as the Vercel website build | Website build is `website/` only |
| Commit `.env`, keys, or installer secrets | Security |
| Mention third-party product names in UI or marketing | Branding rule |
| Use computer-use while the owner is gaming | Owner rule |
| Commit unless the owner asks | Owner rule |
| Push unless the owner asks | Owner rule |

---

## 10. Runtime flow

1. User speaks or types.
2. `submitIntent` in `src/main/runtime.ts` handles stop, dictation, companion actions, and saved routines first.
3. Instant grammar may run a hotkey or scroll with no model call.
4. Otherwise the request enters the FIFO queue.
5. Brain decides chat, desktop action, or ask.
6. Desktop work is planned, checklist is published, task engine runs.
7. Reply is published to `lastReply`. Speech plays unless quiet mode is on.
8. Continuous listening stays open.

Wake path: if wake is on and the session is idle, transcripts that are not "Hey DOIT" are ignored. "Hey DOIT" starts the session. Extra words after the wake phrase are treated as the command.

Prefs persist in `%APPDATA%` userData `doit/doit-prefs.json`. Profile persists in `doit/doit-profile.json`. Memory persists in `doit/doit-memory.json`.

---

## 11. Repository map — every source file

### Root

| File | What it does |
|---|---|
| `HANDOFF.md` | This file. Give it to the next agent. |
| `README.md` | Public product README, download, safety, contribution rules |
| `package.json` | App version 1.4.0, Electron 37.10.3, NSIS + Store appx/MSIX config |
| `package-lock.json` | Lockfile |
| `.env.example` | Safe env template. Never copy real values into docs |
| `.env` | Local secrets. Never commit, never print |
| `vercel.json` | Website install/build, `cleanUrls`, `/privacy` rewrite |
| `tsconfig.node.json` | Main, preload, packages |
| `tsconfig.web.json` | Renderer |
| `electron.vite.config.ts` | Electron Vite config |
| `THIRD_PARTY_NOTICES.md` | Third-party attribution. Do not strip |
| `docs/ARCHITECTURE.md` | Short architecture note |
| `docs/RENDER.md` | Gateway deploy steps |
| `render.yaml` | Render blueprint, if present |

### `src/main`

| File | What it does |
|---|---|
| `index.ts` | App entry. `loadDotEnv(true)`, permissions, tray, windows, runtime, env watcher, worker warmup. Disables renderer backgrounding and timer throttling |
| `runtime.ts` | Central hub. Snapshot, IPC, voice, brain, queue, TTS, companion actions, prefs, profile, checklist, undo, dictation, wake handling |
| `windows.ts` | Frameless overlay windows: orb, tray, approval, cursor, settings. WS_POPUP fixes. Orb position persist |
| `shortcuts.ts` | Copilot key / `Ctrl+Shift+Space`, `Ctrl+Shift+X`, `Ctrl+Shift+D`, `Ctrl+Shift+,`. Also always binds `Ctrl+Shift+Space` as backup |
| `tray.ts` | Native tray icon, speaking icon, app icon |

### `src/preload`

| File | What it does |
|---|---|
| `index.ts` | `window.DOIT` bridge. Includes companion prefs, profile, speak, STT, approvals |
| `index.d.ts` | Types for `window.DOIT` |

### `src/renderer/src`

| File | What it does |
|---|---|
| `main.tsx` | Hash router: orb, tray, approval, cursor, settings |
| `index.css` | Overlay glass, animation, dark readable surfaces. **Do not restyle without permission** |
| `vite-env.d.ts` | Vite client types, gif imports |
| `views/OrbView.tsx` | Edge overlay, buddy, waveform, text box, continuous mic, wake capture, barge-in, reply card, checklist, onboarding, context menu |
| `views/TrayPopover.tsx` | Tray ask box, modes, last reply, recent tasks, active task steps |
| `views/SettingsOverlay.tsx` | Settings card. New controls were added for quiet mode, wake, language, and profile. Do not restyle the card |
| `views/ApprovalOverlay.tsx` | Approval window |
| `views/CursorOverlay.tsx` | Click-through agent cursor and annotations |
| `components/AskCard.tsx` | In-orb ask / confirm card |
| `components/OnboardingCard.tsx` | First-launch welcome, access, sample form |
| `components/HoverTip.tsx` | Hover labels |
| `components/Toggle.tsx` | Settings toggles |
| `components/PokeballMark.tsx` | Docked ball mark |
| `components/DoitMark.tsx` | DOIT mark |
| `lib/voiceVad.ts` | AdaptiveVad. Do not raise floors |
| `lib/wavEncoder.ts` | 16 kHz WAV, normalize, PCM frames |
| `lib/ttsPlayer.ts` | PCM stream player |
| `assets/pokemon/*.gif` | Buddy art. Do not replace without permission |

### `packages`

| File | What it does |
|---|---|
| `shared/types.ts` | Snapshot, tasks, skills, profile, wake, quiet, language, checklist |
| `shared/voiceTurn.ts` | Spoken correction, merge, unfinished utterance, hold time |
| `brain/index.ts` | Conversation brain, language detect, ask helpers, language-lock hint on `answer()` |
| `companion-actions/index.ts` | Matchers and local helpers for the 15 companion features, file safety, prefs/profile stores |
| `command-grammar/index.ts` | Instant commands |
| `sarvam-provider/index.ts` | Chat, STT, TTS, gateway credential |
| `sarvam-provider/tts.ts` | TTS payload, speaker, stream constants |
| `sarvam-provider/realtimeStt.ts` | Realtime STT websocket |
| `gateway-client/index.ts` | Gateway URL and session token |
| `vision-agent/index.ts` | Screen loop, Azure exclusive default, optional failover |
| `task-engine/index.ts` | Task state machine, approvals, honest completion |
| `openclaw-adapter/index.ts` | Responsibility planner |
| `freefall-adapter/index.ts` | Desktop lock wrapper |
| `freefall-adapter/winDesktop.ts` | Warm Win32 worker: launch, type, click, capture, window snap/min/max/close/rect |
| `freefall-adapter/coordinates.ts` | Multi-monitor coordinate mapping |
| `policy-engine/index.ts` | Credential, send, delete, injection guards |
| `tool-router/index.ts` | Route selection |
| `workflow-memory/index.ts` | Memory, app notes, skills, `replayIntent`, `matchReplaySkill` |
| `verification/index.ts` | Evidence helpers |

### Gateway

| File | What it does |
|---|---|
| `apps/gateway/src/server.ts` | Chat, STT, TTS, vision proxy. Holds master keys. TTS stream pipes binary |
| `apps/gateway/package.json` | Gateway scripts |
| `apps/gateway/tsconfig.json` | Gateway TypeScript |

### Tests

| File | What it does |
|---|---|
| `tests/doit.test.ts` | Policy, routing, voice, brain, gateway, companion matchers, safe folder sort. Currently 24 tests |

### Website

Do not restyle the website without permission.

| File | What it does |
|---|---|
| `website/index.html` | Title exactly `DOIT`. Meta description about speaking in English, Hindi, or Hinglish |
| `website/privacy.html` | Privacy MPA entry |
| `website/vite.config.js` | MPA inputs and `/privacy` rewrite |
| `website/src/main.jsx` | Landing entry |
| `website/src/App.jsx` | Landing composition |
| `website/src/privacy.jsx` | Privacy entry |
| `website/src/PrivacyPage.jsx` | Privacy copy |
| `website/src/privacy.css` | Privacy styles |
| `website/src/index.css` | Landing styles |
| `website/src/Logo.jsx` | Landing logo |
| `website/src/LoopVideo.jsx` | Looping clips |
| `website/src/media.js` | Media paths |
| `website/src/download.js` | Download URL |
| `website/src/sections/navigation-and-wallet-hero/*` | Hero |
| `website/src/sections/explore-ethereum/*` | Features |
| `website/src/sections/send-receive-and-swap/*` | Speak / listen / execute |
| `website/src/sections/details-and-real-time/*` | Detail section |
| `website/src/sections/onboarding-and-wallet/*` | Setup section |
| `website/src/sections/wallet-security/*` | Safety section |
| `website/src/sections/understand-wallet-activity/*` | Activity section |
| `website/src/sections/watch-wallets/*` | Watch section |
| `website/src/sections/nft-experience/*` | Extra section |
| `website/src/sections/organise-your-wallet/*` | Organise section |
| `website/src/sections/protect-your-assets/*` | Protect section |
| `website/src/sections/see-everything-clearly/*` | No API key section |
| `website/src/sections/latest-from-family/*` | Updates |
| `website/src/sections/friends-of-family/*` | Quotes |
| `website/src/sections/frequently-asked-questions/*` | FAQ |
| `website/src/sections/explore-family-download-call/*` | Download call |
| `website/src/sections/footer/*` | Footer, Privacy link, DOIT wordmark, Bugg Off |

### Build assets

| Path | What it is |
|---|---|
| `build/icon.png`, `build/icon.ico` | App icon |
| `resources/icon.png`, `resources/tray.png`, `resources/tray-speaking.png` | Runtime icons |
| `build/appx/*` | Store tile logos |
| `build/store/PosterArt-1440x2160.png` | Store poster art, preferred |
| `build/store/PosterArt-720x1080.png` | Store poster art, smaller allowed size |
| `build/store/AppTile-300x300.png` | Store 1:1 tile |
| `build/store/BoxArt-1080x1080.png` | Store box art |

Poster art must be exactly 720x1080 or 1440x2160. The 50x50 `StoreLogo.png` is not poster art.

---

## 12. Companion command phrases

Use these exact families. Matchers live in `packages/companion-actions/index.ts`.

- Routines: `save this as a routine`, `list routines`
- Clipboard: `summarize this`, `translate this to Hindi`, `translate this to English`, `rewrite this shorter`, `paste a reply`
- Screen read: `read this window`, `what does this error say`, `explain this form`
- Undo / history: `undo last action`, `what did you just do`
- Voice prefs: `quiet mode`, `speak answers`, `always reply in Hindi`, `always reply in English`, `listen for hey doit`
- Dictation: `start dictation`, `stop dictation`
- Files: `list downloads`, `find file NAME`, `sort downloads`, `rename A to B`, `move A to documents`, `zip downloads`, `delete file NAME`
- Windows: `put this window left`, `put this on the left`, `put this window right`, `maximize`, `minimize`, `close this window`, `minimize everything else`, `switch to APP`
- Capture: `take a screenshot`, `capture this window`, `copy text from this screen`
- Profile: `show my profile`, `fill this form with my details`

If a phrase is not matched, it falls through to the brain. Do not make matchers so broad that they steal normal chat.

---

## 13. Environment variable names only

Never print values.

```env
SARVAM_API_KEY=
SARVAM_BASE_URL=
SARVAM_CHAT_MODEL=sarvam-105b-conversations
SARVAM_STT_MODEL=saaras:v4
SARVAM_TTS_MODEL=bulbul:v4-flash
AZURE_OPENAI_API_KEY=
AZURE_OPENAI_ENDPOINT=
AZURE_OPENAI_DEPLOYMENT=gpt-6.2-sol
AZURE_OPENAI_API_VERSION=2025-01-01-preview
VISION_ALLOW_FALLBACK=
GEMINI_API_KEY=
GROQ_API_KEY=
OPENROUTER_API_KEY=
DOIT_GATEWAY_URL=
DOIT_GATEWAY_SECRET=
DOIT_USE_GATEWAY=
DOIT_RATE_LIMIT_PER_MIN=45
```

Local `SARVAM_API_KEY` still wins over the gateway unless `DOIT_USE_GATEWAY=1`. The installer must not ship `.env`.

On OpenRouter, only `:free` models are allowed.

---

## 14. Commands (PowerShell 5.1)

```powershell
npm run typecheck
npx esbuild tests/doit.test.ts --bundle --platform=node --format=cjs --outfile=.tmp-doit-test.cjs
node --test .tmp-doit-test.cjs
npm run build
npm run dev
npm run dist:win
npm run dist:store
```

Stop leftover Electron before a restart:

```powershell
Stop-Process -Name electron -Force -ErrorAction SilentlyContinue
```

Website:

```powershell
cd website
npm install
npm run build
```

Vercel must keep using `website/` → `website/dist`.

---

## 15. Store listing notes

- Package type: MSIX
- `runFullTrust` is required because DOIT is a full desktop app that opens apps, clicks, and types after the user asks
- Poster art: `D:\Sarvam\build\store\PosterArt-1440x2160.png`
- First submission: leave What's new blank
- Store description must not include URLs
- Privacy URL: `https://doit-sarvam.vercel.app/privacy`

---

## 16. Git and release state

Pushed on `main`:

- `29f2ce1` privacy page
- `e146519` landing copy
- `428efa5` v1.4.0

Local and not necessarily committed:

- Store MSIX config and tiles
- Companion features and `packages/companion-actions`
- This handoff file

Do not commit or push unless the owner asks.

---

## 17. What the next agent must do

1. Read this file before editing.
2. Do not change UI or colors without permission.
3. Keep every DO and DON'T above.
4. If you add a feature, make it actually work. No stubs.
5. After code edits, run typecheck, tests, and build.
6. Tell the owner to restart DOIT after overlay or main-process changes.

---

## 18. Owner rules, collected

- Keep branding DOIT in the app
- Do not mention third-party product names in UI or marketing
- Never print or commit API keys
- Do not change UI, colors, or look without permission, at any cost
- Text box on an edge, never middle
- Reply box bottom-right
- Dark readable glass
- No tool bubbles
- Replies stay until closed
- Do not raise AdaptiveVad floors
- Continuous listening must keep listening and show that it is listening
- Mic button becomes Stop during a session
- Dock to ball must work while listening
- Do not use computer-use while gaming
- Do not commit unless asked
- After edits, typecheck, tests, and build
- PowerShell uses `;`
- Nothing fake. If it is in the product, it must work
