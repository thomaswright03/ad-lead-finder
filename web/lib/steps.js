// The whole app is the pipeline steps as the menu shows them (lib/pipelineWords.js menuStops: the
// seven steps, with First text, Order by text and Pay as one Messages place) and Results,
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
    // Numbers texts can't reach, kept out of Call today (Thomas, 2026-12-12).
    ['cant', "Can't text", '/cant-text'],
    ['dnc', 'Do Not Call', '/dnc'],
  ],
  // First text, Order by text and Pay are one Messages place in the menu (Thomas, 2026-12-11): one
  // inbox with a stage filter for each (lib/pipelineWords.js menuStops). The stages stay separate
  // underneath: /texts?step=waiting|talking|pay still opens each one.
  inbox: [
    ['texts', 'All conversations', '/texts'],
    ['needs', 'Needs you', '/texts?tab=needs'],
    ['bot', 'Bot and Needs you', '/bot'],
    // Thomas, 2026-12-11: texted back with interest, went quiet, never bought. Drew takes and closes them (lib/closer.js).
    ['closer', 'Interested, never bought', '/closer'],
    ['emails', 'Emails', '/emails'],
    // Thomas, 2026-12-12: the owner says what he would have sent in place of the bot's replies (app/training).
    ['training', 'Training', '/training'],
  ],
  // Thomas, 2026-12-17: between Messages and Flyer made. The leads who texted the bot, most texts first (app/priority).
  priority: [['priority', 'Priority Leads', '/priority']],
  flyer: [
    ['flyers', 'Orders and flyers', '/flyers'],
    // Thomas, 2026-12-16: a chat with Claude (Sonnet) that makes animated flyers (app/ai).
    ['ai', 'Flyer chat', '/ai'],
  ],
  payout: [['payouts', 'Payouts', '/payouts']],
  results: [
    ['report', 'Results', '/report'],
    ['botreport', 'Bot report', '/bot/report'],
    ['records', 'Old records', '/records'],
  ],
  bottleneck: [['bottleneck', 'Bottleneck', '/bottleneck']],
  goals: [['goals', 'Goals', '/goals']],
  work: [
    ['work', 'My work', '/work'],
    ['offers', 'What to offer', '/offers'],
    ['client', 'New client', '/new-client'],
  ],
  profile: [['profile', 'My profile', '/profile']],
  leadership: [['leadership', 'Leadership', '/leadership']],
  settings: [['settings', 'Settings', '/settings']],
  help: [['start', 'Get Started', '/start']],
};
/** A partner's home (Thomas, 2026-12-11): their jobs in order and what a sale pays them. Top of the menu, for the owner and partners. */
export const WORK = { key: 'work', name: 'My work', href: '/work' };
export const RESULTS = { key: 'results', name: 'Results', href: '/report' };
/** Which number is holding the money back (Thomas, 2026-12-11). Below Results, for the owner and partners. */
export const BOTTLENECK = { key: 'bottleneck', name: 'Bottleneck', href: '/bottleneck' };
/** The flyer outreach goals and the pace for each week (Thomas, 2026-12-11). Below Bottleneck, for the owner and partners. */
export const GOALS = { key: 'goals', name: 'Goals', href: '/goals' };
/** Each person's own place: their leads in the pipeline, contact, payout method and password. Below Results. */
export const PROFILE = { key: 'profile', name: 'My profile', href: '/profile' };
/** Who leads the team and how to reach them (Thomas, 2026-12-10). Below My profile, for everyone. */
export const LEADERSHIP = { key: 'leadership', name: 'Leadership', href: '/leadership' };
/** The owner's own place: the latest update, switches and setup (not a pipeline step). */
export const SETTINGS = { key: 'settings', name: 'Settings', href: '/settings' };

/** Everyone's help: what each feature is for and how to use it, and the tour again. Last in the menu. */
export const HELP = { key: 'help', name: 'Get Started', href: '/start' };

// What a salesperson sees (Thomas, 2026-12-11): they call, and answer the texts and emails the bot
// hands to a person on their own leads. These pages are not theirs: the tabs are hidden and each
// page sends them away (lib/access.js salesAway). Find leads and Flyer made go from their menu.
export const SALES_HIDDEN_TABS = [
  'new',
  'leads',
  'import',
  'messages',
  'cant',
  'dnc',
  'bot',
  'closer',
  'flyers',
  'priority',
  'botreport',
  'records',
  'bottleneck',
  'goals',
  'work',
  'offers',
  'client',
];
export const SALES_HIDDEN_STEPS = ['find', 'priority', 'flyer'];
// What a partner does not need (Thomas, 2026-12-31): they close the businesses the bot warmed up, so
// finding leads and the cold-call queue are the owner's and salespeople's. The tabs and menu steps are
// hidden and each page sends a partner to My work (lib/access.js partnerAway). A lead's own page stays.
export const PARTNER_HIDDEN_TABS = ['new', 'leads', 'import', 'calls', 'messages', 'cant', 'dnc'];
export const PARTNER_HIDDEN_STEPS = ['find', 'call'];
/** The menu steps this level does not see. @param {string} level @returns {string[]} */
export const hiddenSteps = (level) => (level === 'sales' ? SALES_HIDDEN_STEPS : level === 'partner' ? PARTNER_HIDDEN_STEPS : []);
/** Only the owner gets these tabs: not partners, not salespeople. */
export const OWNER_ONLY_TABS = ['training', 'ai'];
/** Only salespeople get this tab: the owner and partners have Bot and Needs you. */
const SALES_ONLY_TABS = ['needs'];
/** A salesperson's own names for shared tabs: they see only their own conversations. */
const SALES_LABELS = { texts: 'My conversations' };

/** The tabs of a place as this level sees them. @param {string} place @param {string} level @returns {string[][]} */
export const tabsFor = (place, level) => {
  /** @type {Record<string, string[][]>} */
  const all = TABS;
  /** @type {Record<string, string>} */
  const names = SALES_LABELS;
  return (all[place] || [])
    .filter((/** @type {string[]} */ [key]) => level === 'owner' || !OWNER_ONLY_TABS.includes(key))
    .filter((/** @type {string[]} */ [key]) => (level === 'sales' ? !SALES_HIDDEN_TABS.includes(key) : !SALES_ONLY_TABS.includes(key)))
    .filter((/** @type {string[]} */ [key]) => level !== 'partner' || !PARTNER_HIDDEN_TABS.includes(key))
    .map((/** @type {string[]} */ [key, label, href]) => [key, level === 'sales' ? names[key] || label : label, href]);
};

/** Which of the eight places a page key belongs to; Call when the key is unknown. */
export const placeOf = (current) => Object.keys(TABS).find((k) => TABS[k].some(([key]) => key === current)) || 'call';
