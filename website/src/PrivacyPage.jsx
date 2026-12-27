import Logo from './Logo.jsx'

export default function PrivacyPage() {
  return (
    <div className="privacy-page">
      <header>
        <a className="brand" href="/" aria-label="DOIT home">
          <Logo />
          <span>DOIT</span>
        </a>
        <a className="home" href="/">Back to home</a>
      </header>
      <main>
        <p className="eyebrow">Privacy policy</p>
        <h1>How DOIT handles your information</h1>
        <p className="updated">Last updated 27 December 2026</p>
        <p>
          DOIT is a Windows desktop app from Bugg Off. This page explains what DOIT uses on your PC,
          what can be sent online, and the choices you have.
        </p>

        <h2>What stays on your PC</h2>
        <p>DOIT keeps a few things locally so the app can remember how you use it:</p>
        <ul>
          <li>Your settings, overlay position, and chosen microphone</li>
          <li>Local memory of recent tasks, saved skills, and short notes for apps</li>
        </ul>
        <p>
          You can turn local memory off, or clear it, from Settings. Raw screenshots and microphone
          audio are not kept by default.
        </p>

        <h2>What DOIT uses when you allow it</h2>
        <ul>
          <li>Microphone access, so DOIT can hear you speak</li>
          <li>Screen access, so DOIT can see the window you are working in</li>
          <li>Keyboard and mouse control, so DOIT can finish a task you asked for</li>
          <li>An internet connection, for speech, answers, spoken replies, and screen understanding</li>
        </ul>
        <p>
          Microphone and screen access start only after you allow them. DOIT will not type passwords
          or one time codes. Sending, deleting, and similar actions wait for your OK.
        </p>

        <h2>What is sent online</h2>
        <p>
          When you speak, type, or ask DOIT to look at the screen, the needed audio, text, or
          screenshot is sent through the Bugg Off gateway. The gateway passes that request to the
          services that power DOIT:
        </p>
        <ul>
          <li>Sarvam, for speech to text, answers, and spoken replies</li>
          <li>Azure OpenAI, for looking at the screen</li>
        </ul>
        <p>
          The gateway uses your IP address to apply rate limits. Master API keys stay on the
          gateway. They are not stored in the app you install.
        </p>
        <p>We do not sell your information.</p>

        <h2>Your choices</h2>
        <ul>
          <li>You can deny microphone or screen access</li>
          <li>You can type instead of speaking</li>
          <li>You can turn local memory off or clear it in Settings</li>
          <li>You can uninstall DOIT to remove the app from your PC</li>
        </ul>

        <h2>Children</h2>
        <p>DOIT is not made for children.</p>

        <h2>Changes</h2>
        <p>If this policy changes, we will update this page and the date at the top.</p>

        <h2>Contact</h2>
        <p>
          For privacy questions, open an issue at{' '}
          <a href="https://github.com/garvit-arora/doit-sarvam/issues">GitHub Issues</a>
          {' '}or visit{' '}
          <a href="https://doit-sarvam.vercel.app">doit-sarvam.vercel.app</a>.
        </p>
      </main>
    </div>
  )
}
