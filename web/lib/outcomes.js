// What can happen on a call or message, the status it moves the lead to,
// and when the lead comes back into the queue (days from today; null = never).
export const OUTCOMES = {
  no_answer:      { label: 'No answer',               status: 'attempted',      follow: 1,    kind: 'call', tone: 'plain' },
  voicemail:      { label: 'Left voicemail',          status: 'attempted',      follow: 2,    kind: 'call', tone: 'plain' },
  callback:       { label: 'Call back later',         status: 'callback',       follow: 1,    kind: 'call', tone: 'plain' },
  interested:     { label: 'Interested, send mockup', status: 'interested',     follow: 1,    kind: 'both', tone: 'good' },
  mockup_sent:    { label: 'Mockup sent',             status: 'mockup_sent',    follow: 2,    kind: 'both', tone: 'good' },
  sold:           { label: 'Sold',                    status: 'sold',           follow: null, kind: 'both', tone: 'good' },
  not_interested: { label: 'Not interested',          status: 'not_interested', follow: null, kind: 'both', tone: 'bad' },
  wrong_number:   { label: 'Wrong number',            status: 'bad_number',     follow: null, kind: 'call', tone: 'bad' },
  do_not_call:    { label: 'Do not contact',          status: 'do_not_call',    follow: null, kind: 'both', tone: 'bad' },
  message_sent:   { label: 'Message sent',            status: 'messaged',       follow: 3,    kind: 'message', tone: 'plain' },
  no_reply:       { label: 'Still no reply',          status: 'messaged',       follow: 4,    kind: 'message', tone: 'plain' },
  // Logged by the app itself when a text goes out or comes in; never shown as a button.
  text_sent:      { label: 'Text sent',               status: 'messaged',       follow: 3,    kind: 'auto', tone: 'plain' },
  text_reply:     { label: 'They texted back',        status: null,             follow: null, kind: 'auto', tone: 'good' },
  note:           { label: 'Save note only',          status: null,             follow: null, kind: 'both', tone: 'quiet' },
};

export const STATUSES = {
  new: 'New',
  attempted: 'Tried, no contact',
  messaged: 'Messaged',
  callback: 'Call back',
  interested: 'Interested',
  mockup_sent: 'Mockup sent',
  sold: 'Sold',
  not_interested: 'Not interested',
  bad_number: 'Wrong number',
  do_not_call: 'Do not contact',
};

// Statuses that still need work, so they show up in the queues.
export const OPEN = ['new', 'attempted', 'messaged', 'callback', 'interested', 'mockup_sent'];

export const outcomesFor = (kind) =>
  Object.entries(OUTCOMES).filter(([, o]) => o.kind === 'both' || o.kind === kind);
