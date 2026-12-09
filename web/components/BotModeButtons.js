'use client';

import { useState } from 'react';

// Off / Drafts only / On. Turning the bot On asks once first, saying what will start happening,
// because from then on texts go out to real people without anyone pressing Send.
/** @param {{ mode: string, modes: Record<string, string>, onWords: string, action: (fd: FormData) => Promise<void> }} props */
export default function BotModeButtons({ mode, modes, onWords, action }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <form
        action={async (fd) => {
          await action(fd);
          setAsking(false);
        }}
        className="confirm-on"
        role="alertdialog"
        aria-labelledby="bot-on-q"
      >
        <p id="bot-on-q">
          <b>Turn the bot on?</b> {onWords} Nobody presses Send first.
        </p>
        <div className="buttons">
          <button name="mode" value="on" className="btn primary">
            Yes, turn it on
          </button>
          <button type="button" className="btn" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  return (
    <form action={action} className="buttons modes">
      {Object.entries(modes).map(([key, label]) =>
        key === 'on' && mode !== 'on' ? (
          <button key={key} type="button" className="btn choice" onClick={() => setAsking(true)}>
            {label}
          </button>
        ) : (
          <button key={key} name="mode" value={key} className={`btn choice${mode === key ? ' primary' : ''}`}>
            {label}
          </button>
        ),
      )}
    </form>
  );
}
