// Thomas's hand test (2026-12-15): leads set aside from Call today for him to text by hand from his
// own phone, in three groups at set times, to see what works before anything is automated. A lead
// in the test carries one of these tags; while it does, no queue, no caller and no bot touches it
// (lib/closer.js knownSql). Taking the tag off (on this page or on the lead's page) puts it back.

export const HAND_GROUPS = [
  { tag: 'hand-test-noon', label: 'Hand test: noon', time: '12:00 PM' },
  { tag: 'hand-test-230pm', label: 'Hand test: 2:30 PM', time: '2:30 PM' },
  { tag: 'hand-test-5pm', label: 'Hand test: 5 PM', time: '5:00 PM' },
];
export const HAND_TAGS = HAND_GROUPS.map((g) => g.tag);
/** How many leads one "Set aside" picks. */
export const HAND_COUNT = 30;

/** The group tag for the i-th picked lead (0-based): the first third goes to the first group, and so on. */
export const handGroupFor = (/** @type {number} */ i, /** @type {number} */ total) => {
  const per = Math.max(1, Math.ceil(total / HAND_GROUPS.length));
  return HAND_GROUPS[Math.min(HAND_GROUPS.length - 1, Math.floor(i / per))].tag;
};

/** Text for an SMS link on a phone: sms:+1XXXXXXXXXX. @param {string} phone */
export const smsHref = (phone) => {
  const d = String(phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  return d.length === 10 ? `sms:+1${d}` : null;
};
