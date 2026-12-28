import { DOIT_STORE_URL } from './download.js'
import './microsoft-store-badge.css'

export default function MicrosoftStoreBadge({ className = '', onClick }) {
  return (
    <a
      className={`microsoft-store-badge ${className}`.trim()}
      href={DOIT_STORE_URL}
      onClick={onClick}
    >
      <img
        src="/media/microsoft-store-badge.png"
        alt="Get DOIT from Microsoft Store"
        width="864"
        height="312"
      />
    </a>
  )
}
