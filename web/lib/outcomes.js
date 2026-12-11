// What can happen on a call or message, the status it moves the lead to,
// and when the lead comes back into the queue (days from today; null = never).
export const OUTCOMES = {
  no_answer: { group: 'miss', label: 'Rang and no answer', status: 'attempted', follow: 1, kind: 'call', tone: 'plain' },
  voicemail: { group: 'miss', label: "Didn't ring (straight to voicemail)", status: 'attempted', follow: 2, kind: 'call', tone: 'plain' },
  // The number is out of service. Same ending as a wrong number: it leaves the queue for good.
  disconnected: { group: 'miss', label: 'Disconnected Number', status: 'bad_number', follow: null, kind: 'call', tone: 'bad' },
  // A phone menu or an AI receptionist picked up, not a person: tried again tomorrow, and it counts
  // toward the five tries like any other call that reached nobody (MISSES below).
  robot: { group: 'talk', label: 'AI/Robot answered', status: 'attempted', follow: 1, kind: 'call', tone: 'plain' },
  // On a call lead, Interested hands the lead to the texting bot: the first text goes out at once
  // (saidYes in lib/actions.js).
  interested: { group: 'talk', label: 'Interested', status: 'interested', follow: 1, kind: 'both', tone: 'good' },
  // The caller took the order on the phone and the pay link was made (buyNow in lib/actions.js).
  buy_now: { group: 'talk', label: 'Wants to buy now', status: 'interested', follow: 1, kind: 'call', tone: 'good' },
  // They answered and asked to be emailed instead (often "not interested, just email me"): the
  // caller types the address on the call card, it is saved on the lead, and the first email can
  // go out at once (requestEmail in lib/actions.js). Then the Emails box (/emails) carries on.
  email_requested: { group: 'talk', label: 'Requested an email', status: 'messaged', follow: 7, kind: 'call', tone: 'plain' },
  // The address they gave on the call cannot receive email (the domain check failed and the caller
  // confirmed that is what they said): nothing is emailed, and the lead is called again tomorrow to
  // get a working one (badEmail in lib/actions.js). Not a button of its own: the email form offers it.
  bad_email: { label: 'Bad email', status: 'callback', follow: 1, kind: 'call', tone: 'plain' },
  // Logged by the app itself when Twilio says texts can never reach the number (a landline, a dead
  // number): the lead is called again today to ask for a cell number (lib/textFail.js). Never a button.
  cant_text: { label: "Can't text this number", status: 'callback', follow: 0, kind: 'auto', tone: 'plain' },
  not_interested: { group: 'end', label: 'Not Interested', status: 'not_interested', follow: null, kind: 'both', tone: 'bad' },
  wrong_number: { group: 'end', label: 'Wrong Number', status: 'bad_number', follow: null, kind: 'call', tone: 'bad' },
  // Puts the number on the company's own no-call list for good (the no_contact table).
  do_not_call: { group: 'end', label: 'DO NOT CONTACT AGAIN', status: 'do_not_call', follow: null, kind: 'both', tone: 'bad' },
  message_sent: { group: 'miss', label: 'Message sent', status: 'messaged', follow: 3, kind: 'message', tone: 'plain' },
  no_reply: { group: 'miss', label: 'Still no reply', status: 'messaged', follow: 4, kind: 'message', tone: 'plain' },
  mockup_sent: { group: 'talk', label: 'Sent examples', status: 'mockup_sent', follow: 2, kind: 'message', tone: 'good' },
  sold: { group: 'talk', label: 'Sold', status: 'sold', follow: null, kind: 'message', tone: 'good' },
  // No longer a button (the call card has no "Call back later"); kept so older history still reads.
  callback: { label: 'Call back later', status: 'callback', follow: 1, kind: 'auto', tone: 'plain' },
  // Logged by the app itself when a text goes out or comes in; never shown as a button.
  text_sent: { label: 'Text sent', status: 'messaged', follow: 3, kind: 'auto', tone: 'plain' },
  // The owner's "I know them" button: his intro text to a business he knows (lib/knowThem.js). Never a call button.
  know_them: { label: 'I know them: intro text', status: null, follow: null, kind: 'auto', tone: 'good' },
  text_reply: { label: 'They texted back', status: null, follow: null, kind: 'auto', tone: 'good' },
  note: { group: 'note', label: 'Save note only', status: null, follow: null, kind: 'both', tone: 'quiet' },
};

// The call card (components/CallCard.js): two cards, and what each one opens, in the order shown.
// "buy_now" is not saved by a tap: it opens the order form.
export const CALL_FLOW = [
  { id: 'answered', title: 'Answered', hint: 'Someone picked up', items: ['buy_now', 'interested', 'email_requested', 'not_interested', 'wrong_number', 'robot', 'do_not_call'] },
  { id: 'missed', title: "Didn't Answer", hint: 'Nobody picked up', items: ['disconnected', 'no_answer', 'voicemail'] },
];
// A number that may not be called (outside our area codes, or held by the Do Not Call check) can
// only be closed.
export const CLOSING = ['not_interested', 'wrong_number', 'do_not_call'];
// One line under each button on the call card: what tapping it does.
export const CALL_HINTS = {
  buy_now: 'Take the order now and get their pay link',
  interested: 'OK to text. The bot sends the first text (between 8 AM and 8 PM their time)',
  email_requested: 'Type their email. The first email can go out at once',
  not_interested: 'Leaves the queue',
  wrong_number: 'Leaves the queue',
  robot: 'Back in the queue tomorrow',
  do_not_call: 'On the no-call list for good',
  disconnected: 'Leaves the queue',
  no_answer: 'Back in the queue tomorrow',
  voicemail: 'Back in the queue in 2 days',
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
  bad_number: 'Wrong or dead number',
  unreached: 'Stopped after 5 tries',
  do_not_call: 'Do not contact',
};

// A call lead that was tried this many times and never reached a person (no answer, voicemail or
// only a machine picking up) leaves the queue as "Stopped after 5 tries" (Thomas can change the number here). It can
// still be opened, called by hand from its page and given any outcome, which puts it back.
export const MAX_TRIES = 5;
export const MISSES = ['no_answer', 'voicemail', 'robot'];
export const MAX_TRIES_WHY = `A lead that was tried ${MAX_TRIES} times without reaching a person leaves the queue as "Stopped after 5 tries".`;

// Statuses that still need work, so they show up in the queues.
export const OPEN = ['new', 'attempted', 'messaged', 'callback', 'interested', 'mockup_sent'];

export const outcomesFor = (kind) => Object.entries(OUTCOMES).filter(([, o]) => o.kind === 'both' || o.kind === kind);

// How the buttons are grouped on a lead, in the order they are shown.
export const GROUPS = [
  { id: 'miss', title: "Didn't reach them" },
  { id: 'talk', title: 'Talked to them' },
  { id: 'end', title: 'Dead end' },
];
