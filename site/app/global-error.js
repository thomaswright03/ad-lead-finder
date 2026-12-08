'use client';

// The last resort, when even the site's frame fails. It brings its own minimal styles.
export default function GlobalError({ reset }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, font: '17px/1.55 system-ui, sans-serif', background: '#0d0f14', color: '#f4f4f2' }}>
        <main style={{ maxWidth: 560, margin: '14vh auto 0', padding: '0 20px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.9rem' }}>The site didn&apos;t load.</h1>
          <p style={{ color: '#a3a8b3' }}>Please try again in a moment.</p>
          <p><button onClick={() => reset()} style={{ font: 'inherit', fontWeight: 800, padding: '12px 22px', borderRadius: 12, border: 0, background: '#ff2d3d', color: '#fff', cursor: 'pointer' }}>Try again</button>{' '}
            <a href="/" style={{ color: '#4d9bff', marginLeft: 12 }}>Home page</a></p>
        </main>
      </body>
    </html>
  );
}
