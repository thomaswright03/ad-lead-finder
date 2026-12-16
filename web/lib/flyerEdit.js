// "Change their flyer" (Thomas, 2026-12-16): on a call a business asks for a change to one of its sample
// flyers. The owner or a partner types the change on the Messages page; a run changes that sample in
// place (leadfinder/flyeredit.py, about three minutes), so it stays on the lead and "Signed up on the
// phone" delivers the changed one, without the stamp, when they pay.
// No database here, so the rules can be tested on their own (test/flyerEdit.test.mjs).

/** The most a typed change may be (the same as MAX_ASK in leadfinder/flyeredit.py). */
export const MAX_ASK = 1000;

/** A change still being made counts as lost after this long, and another may be asked. */
export const STUCK_MINUTES = 15;

/** The words the changed sample is texted with; the person may change them first. One question. */
export const EDITED_TEXT = 'Here it is with the changes. How does this look?';

/** The typed change, tidied. @param {unknown} ask */
export const cleanAsk = (ask) =>
  String(ask ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_ASK);

/**
 * Why this change cannot be asked ('' when it can). `kept` are the samples still kept for the lead,
 * `busy` is true while an earlier change for the lead is still being made.
 * @param {{ ask: string, n: number, kept: number[], busy: boolean }} a
 */
export function askProblem({ ask, n, kept, busy }) {
  if (!kept.length) return 'Their sample flyers are no longer kept, so there is nothing to change.';
  if (![1, 2, 3].includes(n) || !kept.includes(n)) return 'Pick which of their samples to change.';
  if (ask.length < 4) return 'Type what should change, like "make the phone number bigger".';
  if (/\d{13,19}/.test(ask.replace(/[ -]/g, ''))) return 'That looks like a card number. Never type one here.';
  if (busy) return 'A change is still being made for this business. Wait for it to finish.';
  return '';
}

/** Still being made (not waiting too long to believe). @param {{ status: string, asked_at: string | Date } | null | undefined} e @param {Date} [now] */
export const isBusy = (e, now = new Date()) => !!e && ['waiting', 'making'].includes(e.status) && now.getTime() - new Date(e.asked_at).getTime() < STUCK_MINUTES * 60_000;

/**
 * Why a pay link for these samples must wait ('' when it need not): one of them is being changed, and the
 * customer would be sold the version from before the change (Thomas, 2026-12-16: "restrict the pay link").
 * @param {number[]} selling @param {{ n: number | string, status: string, asked_at: string | Date }[]} edits @param {Date} [now]
 */
export function payLinkWait(selling, edits, now = new Date()) {
  const e = edits.find((x) => selling.includes(Number(x.n)) && isBusy(x, now));
  return e ? `Sample ${Number(e.n)} is being changed right now. Make the pay link when the new one shows up, in about 3 minutes.` : '';
}

/**
 * The sample's address with the change's number on the end, so a browser (or the phone company) that
 * kept the old video fetches the new one. The route ignores it.
 * @param {string} url @param {number | string | null | undefined} version
 */
export const withVersion = (url, version) => (version ? `${url}?v=${encodeURIComponent(String(version))}` : url);
