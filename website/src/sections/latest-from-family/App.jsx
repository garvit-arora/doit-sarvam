const posts = [
  {
    slug: 'why-family-accounts',
    date: '13 May, 2025',
    title: 'Why We Replaced Cold PowerShell With a Warm Win32 Daemon',
    description: 'Spawning a fresh PowerShell process for every click or screenshot adds 700–900 ms of delay. Keeping one persistent P/Invoke worker warm over stdin/stdout dropped foreground checks from 875 ms to 14 ms (62.5× faster) and emergency key release from 768 ms to 36 ms.'
  },
  {
    slug: 'family-accounts',
    date: '2 April, 2025',
    title: 'Real Human Control — Zero URL Shortcuts',
    description: "Instead of cheating with pre-filled ?view=cm links, DOIT opens Chrome, presses Ctrl+L, types mail.google.com, hits real Enter, spots Compose visually, glides the cursor over, clicks, fills To/Subject/Body, and pauses before Send for your approval."
  }
];

export default function App() {
  return <main className="section-frame">
    <div className="container">
      <section className="latest" aria-labelledby="latest-title">
        <h1 id="latest-title">Engineering notes from DOIT</h1>
        <ul className="posts">
          {posts.map(post => <li key={post.slug}>
            <article className="post">
              <a href={`https://github.com/garvit-arora/doit-sarvam#${post.slug}`}>
                <div className="post-content">
                  <div className="post-media">
                    <div className="image-container"><img src={`https://assets.21st.dev/42nd/studio/17ea4da7718178bf0430d298888b6928c63b2931f6ac4edddf53c83f6974bf35/media/${post.slug}.png`} alt={post.title} width="2160" height="1140" /></div>
                    <p className="date">Published {post.date}</p>
                  </div>
                  <div className="post-copy">
                    <h2>{post.title}</h2>
                    <p className="description">{post.description}</p>
                  </div>
                </div>
              </a>
            </article>
          </li>)}
        </ul>
      </section>
    </div>
  </main>;
}
