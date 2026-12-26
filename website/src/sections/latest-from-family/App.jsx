const posts = [
  {
    image: '/media/code.jpg',
    date: '13 May, 2025',
    title: 'Why We Replaced Cold PowerShell With a Warm Win32 Daemon',
    description: 'Spawning a fresh PowerShell process for every click or screenshot adds 700–900 ms of delay. Keeping one persistent P/Invoke worker warm over stdin/stdout dropped foreground checks from 875 ms to 14 ms (62.5× faster) and emergency key release from 768 ms to 36 ms.'
  },
  {
    image: '/media/email.jpg',
    date: '2 April, 2025',
    title: 'Real Human Control — Zero URL Shortcuts',
    description: 'Instead of cheating with pre-filled ?view=cm links, DOIT opens Chrome, presses Ctrl+L, types mail.google.com, hits real Enter, spots Compose visually, glides the cursor over, clicks, fills To/Subject/Body, and pauses before Send for your approval.'
  }
]

export default function App() {
  return (
    <main className="section-frame">
      <div className="container">
        <section className="latest" aria-labelledby="latest-title">
          <h1 id="latest-title">Engineering notes from DOIT</h1>
          <ul className="posts">
            {posts.map((post) => (
              <li key={post.title}>
                <article className="post">
                  <div className="post-link">
                    <div className="post-content">
                      <div className="post-media">
                        <div className="image-container">
                          <img src={post.image} alt={post.title} width="1600" height="900" />
                        </div>
                        <p className="date">Published {post.date}</p>
                      </div>
                      <div className="post-copy">
                        <h2>{post.title}</h2>
                        <p className="description">{post.description}</p>
                      </div>
                    </div>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
