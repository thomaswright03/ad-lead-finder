// What Twilio says happened to a text we sent, in the order it can happen. A failed or
// undelivered text ranks last, so a late "sent" report never hides it.
export const DELIVERY_RANK = { accepted: 1, scheduled: 1, queued: 2, sending: 3, sent: 4, delivered: 5, read: 6, undelivered: 7, failed: 7, canceled: 7 };

// The carrier error codes people actually see, in plain words.
const CODES = {
  30003: 'the phone is off or out of service',
  30004: 'the number blocked it',
  30005: 'the number does not exist',
  30006: 'it is a landline or cannot get texts',
  30007: 'the carrier filtered it as spam',
  30008: 'the carrier gave no reason',
  12300: 'Twilio could not load the pictures or videos',
  11200: 'Twilio could not load the pictures or videos',
  30019: 'the pictures or videos were too big',
  // Problems with our own number's texting registration (A2P 10DLC), not with the lead's phone.
  30034: 'our texting number is not registered for business texts (Twilio A2P)',
  30032: 'our toll-free number is not verified',
  30023: "our number hit the carriers' daily limit",
  30027: "our number hit T-Mobile's daily limit",
  21211: 'it is not a real phone number',
  21614: 'it is not a cell phone',
  21610: 'they replied STOP',
  // From the line check before a first text (lib/lineCheck.js), not from a text that bounced.
  lookup_landline: "Twilio's line check says it is a landline",
  lookup_invalid: "Twilio's line check says it is not a real phone number",
  lookup_voip: "Twilio's line check says it is an office internet phone line, which usually can't get texts",
  lookup_other: "Twilio's line check could not confirm it is a cell phone",
};

/** The plain-words reason for a Twilio error code, or '' when it has none. @param {unknown} code */
export const failWhy = (code) => /** @type {Record<string, string>} */ (CODES)[String(code || '')] || '';

/**
 * The line under a text we sent: { text, bad } or null for a text that is not ours or not tracked.
 * @param {{ direction: string, status?: string | null, error_code?: string | null }} m
 */
export function deliveryLabel(m) {
  if (m.direction !== 'out' || !m.status) return null;
  const s = m.status.toLowerCase();
  if (s === 'failed' || s === 'undelivered' || s === 'canceled') {
    const why = failWhy(m.error_code) || (m.error_code ? `error ${m.error_code}` : '');
    return { text: `Not delivered${why ? `: ${why}` : ''}`, bad: true };
  }
  if (s === 'delivered' || s === 'read') return { text: 'Delivered', bad: false };
  if (s === 'sent') return { text: 'Sent', bad: false };
  return { text: 'Sending…', bad: false };
}
