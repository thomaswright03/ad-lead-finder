// The whole app is eight places: the seven pipeline steps (lib/pipelineWords.js) and Results,
// plus the owner's Settings.
// Each older page lives under one of them as a tab: [key, label, href]. A page tells the menu
// where it is with <Nav current="key" />.

export const TABS = {
  find: [
    ['new', 'Found today', '/leads?step=new'],
    ['leads', 'All leads', '/leads'],
    ['import', 'Import', '/import'],
  ],
  call: [
    ['calls', 'Call today', '/'],
    ['messages', 'No phone', '/messages'],
    ['dnc', 'Do Not Call', '/dnc'],
  ],
  text: [
    ['waiting', 'Waiting for an answer', '/texts?step=waiting'],
    ['texts', 'All conversations', '/texts'],
    ['emails', 'Emails', '/emails'],
  ],
  order: [
    ['talking', 'Talking with the bot', '/texts?step=talking'],
    ['bot', 'Bot and Needs you', '/bot'],
  ],
  pay: [['pay', 'Has the pay link', '/texts?step=pay']],
  flyer: [['flyers', 'Orders and flyers', '/flyers']],
  payout: [['payouts', 'Payouts', '/payouts']],
  results: [
    ['report', 'Results', '/report'],
    ['botreport', 'Bot report', '/bot/report'],
    ['records', 'Old records', '/records'],
  ],
  profile: [['profile', 'My profile', '/profile']],
  leadership: [['leadership', 'Leadership', '/leadership']],
  settings: [['settings', 'Settings', '/settings']],
  help: [['start', 'Get Started', '/start']],
};
export const RESULTS = { key: 'results', name: 'Results', href: '/report' };
/** Each person's own place: their leads in the pipeline, contact, payout method and password. Below Results. */
export const PROFILE = { key: 'profile', name: 'My profile', href: '/profile' };
/** Who leads the team and how to reach them (Thomas, 2026-12-10). Below My profile, for everyone. */
export const LEADERSHIP = { key: 'leadership', name: 'Leadership', href: '/leadership' };
/** The owner's own place: the latest update, switches and setup (not a pipeline step). */
export const SETTINGS = { key: 'settings', name: 'Settings', href: '/settings' };

/** Everyone's help: what each feature is for and how to use it, and the tour again. Last in the menu. */
export const HELP = { key: 'help', name: 'Get Started', href: '/start' };

/** Which of the eight places a page key belongs to; Call when the key is unknown. */
export const placeOf = (current) => Object.keys(TABS).find((k) => TABS[k].some(([key]) => key === current)) || 'call';
