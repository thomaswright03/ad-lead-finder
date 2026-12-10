// How a queue page works, as three small steps with icons instead of a sentence. A soft light
// passes along them when the page opens (app/revamp.css, .how), then they sit still.

/** @type {Record<string, string>} */
const ICONS = {
  phone:
    'M6.6 3.5c.5-.5 1.3-.5 1.7.1l1.6 2.4c.3.5.2 1.1-.2 1.5l-1 1c.9 1.7 2.3 3.1 4 4l1-1c.4-.4 1-.5 1.5-.2l2.4 1.6c.6.4.6 1.2.1 1.7l-1.1 1.1c-.9.9-2.3 1.2-3.5.7-4.2-1.8-7.6-5.2-9.4-9.4-.5-1.2-.2-2.6.7-3.5z',
  tap: 'M9 9V4.5a1.5 1.5 0 0 1 3 0V10l3.6.8c1 .2 1.6 1.2 1.4 2.2l-.8 3.7c-.2.8-.9 1.3-1.7 1.3H9.8c-.6 0-1.1-.3-1.4-.8L5.6 13c-.5-.8.3-1.8 1.2-1.4L9 12.6',
  next: 'M4 10h10m-4-5 5 5-5 5',
  find: 'M8.5 3.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm3.6 8.6 4.4 4.4',
  shot: 'M6 3.5h8c.8 0 1.5.7 1.5 1.5v10c0 .8-.7 1.5-1.5 1.5H6c-.8 0-1.5-.7-1.5-1.5V5c0-.8.7-1.5 1.5-1.5zm-1.5 9 3-3 2.5 2.5 2-2 3.5 3.5',
  chat: 'M4 5.5C4 4.7 4.7 4 5.5 4h9c.8 0 1.5.7 1.5 1.5v6c0 .8-.7 1.5-1.5 1.5H9l-3.5 3v-3h0c-.8 0-1.5-.7-1.5-1.5z',
};

const STEPS = {
  call: [
    ['phone', 'Call'],
    ['tap', 'Tap what happened'],
    ['next', 'Next one appears'],
  ],
  shot: [
    ['shot', 'Screenshot the ad'],
    ['chat', 'Text it to the number'],
    ['phone', 'It lands in Call today'],
  ],
  message: [
    ['find', 'Find their page'],
    ['chat', 'Message them yourself'],
    ['tap', 'Tap what happened'],
  ],
};

/** @param {{ kind: 'call' | 'message' | 'shot' }} props */
export default function HowSteps({ kind }) {
  return (
    <ol className="how" aria-label="How this page works">
      {STEPS[kind].map(([icon, label], k) => (
        <li key={label} style={/** @type {import('react').CSSProperties} */ ({ '--k': k })}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d={ICONS[icon]} />
          </svg>
          {label}
        </li>
      ))}
    </ol>
  );
}
