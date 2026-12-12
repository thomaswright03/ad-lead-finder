import { CACHE_MS, summarize } from './twilioUsageRules';

// Twilio usage and cost for Settings > Usage, asked from Twilio only when the owner opens that card
// (app/api/twilio/usage), and kept CACHE_MS in this server's memory. No database read or write.
// Uses the TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN the app already texts with.

/** @type {{ at: number, value: any } | null} */
let kept = null;

/**
 * @param {{ get?: typeof fetch, now?: number, fresh?: boolean }} [opts]
 * @returns {Promise<{ error: string } | { error: null, today: ReturnType<typeof summarize>, month: ReturnType<typeof summarize>, balance: { amount: number, currency: string } | null, numbers: string[], asOf: string }>}
 */
export async function twilioUsage({ get = fetch, now = Date.now(), fresh = false } = {}) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return { error: 'Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in this app’s Vercel settings to see Twilio usage.' };
  if (!fresh && kept && now - kept.at < CACHE_MS) return kept.value;
  const headers = { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` };
  /** @param {string} path */
  const ask = async (path) => {
    const res = await get(`https://api.twilio.com/2010-04-01/Accounts/${sid}${path}`, { headers, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`Twilio answered ${res.status}`);
    return res.json();
  };
  try {
    const [today, month, balance, numbers] = await Promise.all([
      ask('/Usage/Records/Today.json?PageSize=1000'),
      ask('/Usage/Records/ThisMonth.json?PageSize=1000'),
      // Not every account may read its balance (subaccounts can't): show the rest without it.
      ask('/Balance.json').catch(() => null),
      ask('/IncomingPhoneNumbers.json?PageSize=20').catch(() => null),
    ]);
    const amount = Number(balance?.balance);
    const from = process.env.TWILIO_FROM || '';
    const value = {
      error: null,
      today: summarize(today.usage_records),
      month: summarize(month.usage_records),
      balance: balance && Number.isFinite(amount) ? { amount, currency: String(balance.currency || 'USD') } : null,
      numbers: numbers?.incoming_phone_numbers?.length
        ? numbers.incoming_phone_numbers.map((/** @type {{ phone_number: string }} */ n) => n.phone_number)
        : from.startsWith('+')
          ? [from]
          : [],
      asOf: new Date(now).toISOString(),
    };
    kept = { at: now, value };
    return value;
  } catch (e) {
    console.error('Settings: Twilio usage:', e.message);
    return { error: `Twilio could not be asked right now (${e.message}). Try again in a few minutes.` };
  }
}

/** For tests: forget the kept answer. */
export function forgetTwilioUsage() {
  kept = null;
}
