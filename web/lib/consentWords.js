import { CODE, SITE } from './templates.js';

// The fixed wording of the permission step, with nothing else in this file so it can be tested
// on its own. See lib/consent.js for what it is for.

const COMPANY = () => process.env.TEXT_COMPANY || 'Wright AI Solutions';

/** The one text that may go to a number with no permission on file. */
export const consentRequest = (business) =>
  `${COMPANY()}: you said we could text you about ad flyers for ${String(business || 'your business').trim().slice(0, 60)}. `
  + 'Reply YES to get marketing texts from us at this number. Some are written with automated help. '
  + 'Up to 4 msgs/month. Consent is not a condition of buying. Msg & data rates may apply. Reply STOP to opt out.';

/** What they get right after their YES. Fixed wording, no AI. */
export const afterYes = () =>
  `Thanks, you're set. Here are examples of the flyers we make for local businesses: ${SITE} `
  + `Your promo code ${CODE} brings a flyer down to $14.99 (regular $24.99). `
  + 'Any questions, just text back. Reply STOP to opt out.';

/** A whole-message yes: "YES", "Yes.", "yes please", "yep", "ok". Not "yes but call me first". */
export const saysYes = (body) =>
  /^(yes|y|yep|yeah|yup|ok|okay|sure|yes please|yes thanks|yes thank you|yes you can)$/.test(
    String(body || '').trim().toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim());
