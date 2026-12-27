const posts = [
  {
    image: '/media/code.jpg',
    date: '13 May, 2025',
    title: 'Why we keep one Windows helper running',
    description: 'Starting a new PowerShell process for every click or screenshot added about 700 to 900 ms. Keeping one helper running cut window checks from 875 ms to 14 ms, and emergency key release from 768 ms to 36 ms.',
    href: 'https://github.com/garvit-arora/doit-sarvam'
  },
  {
    image: '/media/email.jpg',
    date: '2 April, 2025',
    title: 'It uses Gmail the way you do',
    description: 'DOIT does not jump in with a prefilled mail link. It opens Chrome, goes to Gmail, clicks Compose, fills in the recipient, subject, and message, then waits for you before Send.',
    href: 'https://github.com/garvit-arora/doit-sarvam'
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
