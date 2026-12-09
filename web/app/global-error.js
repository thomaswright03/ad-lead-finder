'use client';

import './globals.css';

// The last resort, when even the app's frame fails. It loads the app's stylesheet itself,
// because the frame that normally brings it is the part that failed.
export default function GlobalError({ reset }) {
  return (
    <html lang="en">
      <body>
        <main id="main" tabIndex={-1} className="oops">
          <h1>The app didn&apos;t load.</h1>
          <p>Try again in a moment. If it keeps happening, the owner can see what is down on the status page.</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => reset()}>
              Try again
            </button>
            <a href="/">Back to Call today</a>
          </div>
        </main>
      </body>
    </html>
  );
}
