import { sql } from './db';
import { textTables } from './texts';

// Who may be texted (table text_consents). Since 2026-12-24 text 1 after a yes on a call is the
// confirmation request (confirmAsk): only their YES opens texting, and it gets the welcome with the
// examples. Before that, since 2026-12-07: a business says yes to
// texts on a call, and someone marks that on the lead (their name and the time are kept with the
// tag). Text 1 only asks "is this ...?". It and their answer are stored here, and nothing else goes
// to the number until they answer. A business that texted first gets nothing from the bot at all
// (Thomas, 2026-12-14): a person may answer it from Texts. The same sentences are in leadfinder/textbot.py, so the bot and the app agree.

export {
  afterConfirm,
  afterHello,
  afterYes,
  askAgain,
  asksWhoThisIs,
  confirmAsk,
  confirmsItIsThem,
  withName,
  examplePictures,
  hello,
  introMessage,
  introPictures,
  introText,
  isConfirmAsk,
  isHello,
  isSpanish,
  saysNo,
  saysYes,
} from './consentWords.js';

/** The record for these ten digits, or undefined. `yes_at` is set once they answered the first text (or said YES). */
export async function consentFor(phone) {
  await textTables();
  const [row] = await sql`select * from text_consents where phone = ${phone}`;
  return row;
}

/** Their YES arrived. Returns true when this was the reply that gave permission. */
export async function recordYes(phone, { body, textId = null }) {
  await textTables();
  const done = await sql`update text_consents set yes_at = now(), yes_body = ${String(body).slice(0, 200)}, yes_text_id = ${textId}
                         where phone = ${phone} and yes_at is null returning phone`;
  return done.length > 0;
}
