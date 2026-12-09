'use client';

import './globals.css';

// The last resort, when even the site's frame fails. It loads the site's stylesheet itself,
// because the frame that normally brings it is the part that failed.
export default function GlobalError({ reset }) {
  return (
    <html lang="en">
      <body>
        <main id="main" tabIndex={-1} className="wrap oops">
          <h1>The site didn&apos;t load.</h1>
          <p>Please try again in a moment.</p>
          <div className="cta">
            <button type="button" className="btn" onClick={() => reset()}>
              Try again
            </button>
            <a href="/" className="btn ghost">
              Home page
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
