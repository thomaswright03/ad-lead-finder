'use client';

// The last resort, when even the app's frame fails. It brings its own minimal styles.
export default function GlobalError({ reset }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, font: '16px/1.5 system-ui, sans-serif', background: '#f5f2ea', color: '#17212f' }}>
        <main style={{ maxWidth: 520, margin: '14vh auto 0', padding: '0 16px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.8rem' }}>The app didn&apos;t load.</h1>
          <p>Try again in a moment. If it keeps happening, the owner can see what is down on the status page.</p>
          <p><button onClick={() => reset()} style={{ font: 'inherit', padding: '10px 18px', borderRadius: 10, border: '1px solid #ccc', cursor: 'pointer' }}>Try again</button>{' '}
            <a href="/">Back to Call today</a></p>
        </main>
      </body>
    </html>
  );
}
