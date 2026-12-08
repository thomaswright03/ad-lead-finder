import { CODE, SITE } from './templates.js';

// The fixed wording of the permission step, with nothing else in this file so it can be tested
// on its own. See lib/consent.js for what it is for.

const COMPANY = () => process.env.TEXT_COMPANY || 'Wright AI Solutions';

/** The fine print that makes their YES count as written permission. It stays in the same text as
 *  the question: a YES only agrees to what the text told them. */
export const FINE_PRINT = "(You're agreeing to marketing texts from us, some automated. Not required to buy. Msg & data rates may apply. STOP to opt out.)";

const firstName = (from) => (/^bot/i.test(String(from || '').trim()) ? '' : String(from || '').trim().split(/\s+/)[0].replace(/[^\p{L}'-]/gu, '').slice(0, 20));

/**
 * The one text that may go to a number with no permission on file. It reads as a follow-up to the
 * call where they said yes, asks one question, and ends with the fine print.
 * from: the name of the person who pressed the button, so it is signed by whoever made the call.
 * The bot's own copy (leadfinder/textbot.py) is the same text with no name.
 */
export const consentRequest = (business, from) => {
  const name = firstName(from);
  const biz = String(business || 'your business').trim().slice(0, 60);
  return name
    ? `Hey, it's ${name} with ${COMPANY()}, following up on our call about ads for ${biz}. Can I text you a few examples and pricing? Reply YES and I'll send them.\n\n${FINE_PRINT}`
    : `Hey, it's ${COMPANY()}, following up on our call about ads for ${biz}. Can we text you a few examples and pricing? Reply YES and we'll send them.\n\n${FINE_PRINT}`;
};

/** What they get right after their YES. Fixed wording, no AI. It ends with a question, so the next
 *  thing they do is answer it, and carries the "how often" line the first text has no room for. */
export const afterYes = () =>
  `Perfect. Here's what we make: ${SITE} Your promo code ${CODE} gets flyers from $14.99. `
  + 'Take a look and tell me which style you like best. Msg frequency varies. Reply STOP to opt out.';

/** A whole-message yes: "YES", "Yes.", "yes please", "ya", "send them", "go ahead".
 *  Not "yes but call me first": anything with more in it is read by a person. */
export const saysYes = (body) =>
  /^(yes|y|ya|yea|yep|yeah|yup|yes sir|ok|okay|k|kk|sure|sure thing|ok sure|okay sure|for sure|absolutely|definitely|please do|go ahead|sounds good|yes please|yes thanks|yes thank you|yes you can|(yes |ya |yeah |sure |ok |okay |please )?send (them|it|em)( over)?( please)?)$/.test(
    String(body || '').trim().toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim());
