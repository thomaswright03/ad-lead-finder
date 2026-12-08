// What can happen on a call or message, the status it moves the lead to,
// and when the lead comes back into the queue (days from today; null = never).
export const OUTCOMES = {
  no_answer:      { group: 'miss', label: 'No answer',               status: 'attempted',      follow: 1,    kind: 'call', tone: 'plain' },
  voicemail:      { group: 'miss', label: 'Left voicemail',          status: 'attempted',      follow: 2,    kind: 'call', tone: 'plain' },
  callback:       { group: 'talk', label: 'Call back later',         status: 'callback',       follow: 1,    kind: 'call', tone: 'plain' },
  interested:     { group: 'talk', label: 'Interested', status: 'interested',     follow: 1,    kind: 'both', tone: 'good' },
  mockup_sent:    { group: 'talk', label: 'Sent examples',             status: 'mockup_sent',    follow: 2,    kind: 'both', tone: 'good' },
  sold:           { group: 'talk', label: 'Sold',                    status: 'sold',           follow: null, kind: 'both', tone: 'good' },
  not_interested: { group: 'end', label: 'Not interested',          status: 'not_interested', follow: null, kind: 'both', tone: 'bad' },
  wrong_number:   { group: 'end', label: 'Wrong number',            status: 'bad_number',     follow: null, kind: 'call', tone: 'bad' },
  do_not_call:    { group: 'end', label: 'Do not contact',          status: 'do_not_call',    follow: null, kind: 'both', tone: 'bad' },
  message_sent:   { group: 'miss', label: 'Message sent',            status: 'messaged',       follow: 3,    kind: 'message', tone: 'plain' },
  no_reply:       { group: 'miss', label: 'Still no reply',          status: 'messaged',       follow: 4,    kind: 'message', tone: 'plain' },
  // Logged by the app itself when a text goes out or comes in; never shown as a button.
  text_sent:      { label: 'Text sent',               status: 'messaged',       follow: 3,    kind: 'auto', tone: 'plain' },
  text_reply:     { label: 'They texted back',        status: null,             follow: null, kind: 'auto', tone: 'good' },
  note:           { group: 'note', label: 'Save note only',          status: null,             follow: null, kind: 'both', tone: 'quiet' },
};

export const STATUSES = {
  new: 'New',
  attempted: 'Tried, no contact',
  messaged: 'Messaged',
  callback: 'Call back',
  interested: 'Interested',
  mockup_sent: 'Examples sent',
  sold: 'Sold',
  not_interested: 'Not interested',
  bad_number: 'Wrong number',
  unreached: 'Stopped after 5 tries',
  do_not_call: 'Do not contact',
};

// A call lead that was tried this many times with no answer or only a voicemail, and never
// reached, leaves the queue as "Stopped after 5 tries" (Thomas can change the number here). It can
// still be opened, called by hand from its page and given any outcome, which puts it back.
export const MAX_TRIES = 5;
export const MISSES = ['no_answer', 'voicemail'];
export const MAX_TRIES_WHY = `A lead that was tried ${MAX_TRIES} times with no answer or only a voicemail leaves the queue as "Stopped after 5 tries".`;

// Statuses that still need work, so they show up in the queues.
export const OPEN = ['new', 'attempted', 'messaged', 'callback', 'interested', 'mockup_sent'];

export const outcomesFor = (kind) =>
  Object.entries(OUTCOMES).filter(([, o]) => o.kind === 'both' || o.kind === kind);

// How the buttons are grouped on a lead, in the order they are shown.
export const GROUPS = [
  { id: 'miss', title: "Didn't reach them" },
  { id: 'talk', title: 'Talked to them' },
  { id: 'end', title: 'Dead end' },
];
