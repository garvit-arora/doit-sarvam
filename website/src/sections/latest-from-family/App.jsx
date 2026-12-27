const posts = [
  {
    image: '/media/code.jpg',
    date: '27 December, 2026',
    title: 'Web search and email drafts',
    description: 'Search opens results in your default browser. Review an email draft in DOIT or open it in your default mail app. Both work independently of the Windows desktop helper.',
    href: 'https://github.com/garvit-arora/doit-sarvam/releases/tag/v1.4.4'
  },
  {
    image: '/media/form.jpg',
    date: '27 December, 2026',
    title: 'Easier setup on Windows',
    description: 'The dark welcome screen gives your microphone and screen separate controls. Grant screen access during a task to continue, or open Windows microphone settings from DOIT when Windows blocks access.',
    href: 'https://github.com/garvit-arora/doit-sarvam/releases/tag/v1.4.3'
  }
]

export default function App() {
  return (
    <main className="section-frame">
      <div className="container">
        <section className="latest" aria-labelledby="latest-title">
          <h1 id="latest-title">What’s new in DOIT</h1>
          <ul className="posts">
            {posts.map((post) => (
              <li key={post.title}>
                <article className="post">
                  <a className="post-link" href={post.href} target="_blank" rel="noopener noreferrer">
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
                  </a>
                </article>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
