import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { OrbView } from './views/OrbView'
import { TrayPopover } from './views/TrayPopover'
import { ApprovalOverlay } from './views/ApprovalOverlay'
import { CursorOverlay } from './views/CursorOverlay'
import { SettingsOverlay } from './views/SettingsOverlay'
import type { RuntimeSnapshot } from '../../../packages/shared/types'

const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null)
  const route = window.location.hash.replace(/^#/, '') || 'orb'

  useEffect(() => {
    window.DOIT?.getSnapshot().then(setSnapshot).catch(() => {})
    const off = window.DOIT?.onSnapshot(setSnapshot)
    return () => off?.()
  }, [])

  if (route === 'tray') return <TrayPopover snapshot={snapshot} />
  if (route === 'approval') return <ApprovalOverlay snapshot={snapshot} />
  if (route === 'cursor') return <CursorOverlay snapshot={snapshot} />
  if (route === 'settings') return <SettingsOverlay snapshot={snapshot} />
  return <OrbView snapshot={snapshot} />
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
