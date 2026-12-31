import { CODE, LOWEST, SITE } from './templates.js';
import { isSpanish } from './lang.js';
import { appUrl, LIVE } from './urls';

// The fixed wording of the first texts, with nothing else in this file so it can be tested on its
// own. How it goes (Thomas, 2026-12-07): they agree to texts on the call; text 1 only asks if it
// is them; when they answer, text 2 says who we are and sends the examples and the promo code.
// See lib/consent.js for what is stored.

const COMPANY = () => process.env.TEXT_COMPANY || 'Wright AI Solutions';

const firstName = (from) =>
  /^bot/i.test(String(from || '').trim())
    ? ''
    : String(from || '')
        .trim()
        .split(/\s+/)[0]
        .replace(/[^\p{L}'-]/gu, '')
        .slice(0, 20);

const SUFFIX = /[\s,]+(?:l\.?l\.?c\.?|p\.?l\.?l\.?c\.?|inc\.?|incorporated|corp\.?|corporation|co\.?|ltd\.?|company)$/i;

/** The business name as a person would say it in a text: no "LLC" or "Inc." on the end, and a long
 *  name cut at a whole word, never mid-word (short_name in leadfinder/textbot.py is the same). */
/** A scraped page name without its leftovers (the audit, 2026-12-15: "is this got screens? az llc |
 *  screen repair?", "remmy remodeling & design l", "v & h landscaping&harsdcaping" went out as written):
 *  only what stands before a " | " tagline, no half word left by a name cut off with "...", and a space
 *  on each side of "&". tidy_name in leadfinder/textbot.py is the same.
 *  @param {string | null | undefined} business */
export const tidyName = (business) => {
  let name = String(business || '')
    .trim()
    .replace(/\s+/g, ' ');
  name = name.split(/\s+\|\s+|\s+[\u2013\u2014]\s+/)[0].trim() || name;
  if (/(\.{3}|\u2026)$/.test(name)) name = name.replace(/\s*\S*(\.{3}|\u2026)$/, '').trim() || name.replace(/(\.{3}|\u2026)$/, '');
  name = name.replace(/\s*&\s*/g, ' & ');
  return name.replace(/(?:\s+(?:and|&|of|the|for|-))+$/i, '').replace(/^[\s,.|&-]+|[\s,.|&-]+$/g, '') || name;
};

export const shortName = (business, limit = 40) => {
  let name = tidyName(business);
  name = name.replace(SUFFIX, '').replace(/^[\s,.-]+|[\s,.-]+$/g, '') || name;
  if (name.length > limit) {
    const words = name.split(' ');
    let out = '';
    for (const w of words) {
      if (`${out} ${w}`.trim().length > limit) break;
      out = `${out} ${w}`.trim();
    }
    name = (out || words[0].slice(0, limit)).replace(/(?:\s+(?:and|&|of|the|for|-|\|))+$/i, '').replace(/[\s,.|&-]+$/, '');
  }
  return name || 'your business';
};

/** Text 1, to a business that said yes to texts on a call. Thomas's wording. */
export const hello = (business, { spanish = false } = {}) => {
  const biz = shortName(business);
  if (spanish) return `Hola, ¿es usted ${biz} o el dueño de ${biz}?`;
  return `Hey is this ${biz} or the owner of ${biz}?`;
};

/** True for a stored first text (as against the written permission request). */
export const isHello = (wording) => /^(?:Hey is this |Hola, ¿es usted )/.test(String(wording || ''));

/** How every first text to a new number ends. Thomas's wording, 2026-12-07; lowercase "stop," since 2026-12-11. */
export const STOP_LINE = "(if you say stop, we'll leave you alone)";
/** The same line in Spanish. STOP still works, and so do ALTO, PARAR and BAJA (stopRequestReason). */
const STOP_LINE_ES = '(si dice alto o stop, no le escribimos más)';

/** "I know them", text 2 (Thomas, 2026-12-12): no videos yet. Thomas, 2026-12-13 (Unique Dent
 *  Removal): asks how their advertising is going instead of "good at what you do. How long have you
 *  guys been in business?". After they say it is them, a short
 *  warm-up about their business comes first (this question, then the bot asks how long they have been
 *  on social media and which post does well), and only then the pitch with the three videos
 *  (leadfinder/botprompts.py WARM_UP). His wording; he can change it on Settings, where it is kept in
 *  bot_settings under INTRO_KEY. COMPANY NAME is filled in with the business name. (Until 2026-12-12
 *  text 2 was "Hey COMPANY NAME I make flyers ... Which of these do you like best?" with the videos,
 *  kept under the key intro_text; 13 got it, none went on.) */
export const INTRO_TEXT = "I saw your company COMPANY NAME on social media and I can see you guys are investing in advertising. How's that going?";
export const INTRO_KEY = 'intro_warmup_text';
/** The first text of "I know them" (Thomas, 2026-12-11 10:45 AM): only asks if it is them. The intro
 *  above and its three videos go only once they answer (lib/inbound.js). Kept under FIRST_KEY. */
export const FIRST_TEXT = 'Is this COMPANY NAME?';
export const FIRST_KEY = 'intro_first_text';
/** "I know them" in Spanish (Thomas, 2026-12-11 3:31 PM), for a lead whose ad is in Spanish or who
 *  answers in Spanish. Fixed wording (mine, after his English), not edited on Settings. */
export const FIRST_TEXT_ES = '¿Es usted COMPANY NAME?';
export const INTRO_TEXT_ES = 'Vi su empresa COMPANY NAME en redes sociales y veo que están invirtiendo en publicidad. ¿Cómo les está yendo?';
/** True for the Spanish "I know them" first question (or the Facebook ad one) as sent. @param {unknown} wording */
export const isSpanishAsk = (wording) => /^¿Es (usted |este su anuncio)/.test(String(wording || ''));
export const INTRO_MAX = 320;
/** The intro with the business name filled in. @param {string} template @param {string} business */
export const introText = (template, business) =>
  String(template || INTRO_TEXT)
    .trim()
    .replace(/COMPANY NAME/g, shortName(business).toLowerCase())
    .slice(0, INTRO_MAX + 60);
/**
 * Text 2 of "I know them", the warm-up question, as sent: no videos and no stop line (Thomas,
 * 2026-12-11 5:50 PM: the stop line goes on the pitch, the text where we first offer the service,
 * PITCH_STOP_LINE in leadfinder/textbot.py). In Spanish it is always the fixed Spanish text.
 * @param {string} template @param {string} business @param {{ spanish?: boolean }} [o]
 */
export const introMessage = (template, business, { spanish = false } = {}) => introText(spanish ? INTRO_TEXT_ES : template || INTRO_TEXT, business);

/** Their answer to "Is this ...?" also asks who we are ("Yes who's asking", "sí, ¿quién habla?").
 * @param {string} body */
export const asksWhoThisIs = (body) =>
  // "what's your name" too (Gutter Cleaning, 2026-12-15: "Yes of course I would love to help what's your name" got no name).
  /\bwho('?s| is| are| dis| this)?\b|\bqui[eé]n\b|\b(what'?s|what is|whats) (your|ur) name\b|\b(your|ur) name\?|\bc[oó]mo se llama\b|\bsu nombre\b/i.test(String(body || ''));

/**
 * Their yes asks what we want, as if we were a customer of theirs ("Yes! How can I help you", "Do you need
 * service?", "Are you looking to buy?", "Why do you ask?", "Do you have a pool deck or patio project?",
 * "Would you like to schedule an appointment?"). In Facebook Campaign 3.0 that question got no answer and,
 * 15 minutes later, the samples (2026-12-15): 3 of that day's 5 stops came right after, from businesses that
 * had asked us what we needed. They get one plain line at once (AD3_NOT_A_CUSTOMER).
 * @param {string} body
 */
export const asksWhatWeWant = (body) =>
  /\b(how|what) (can|may|could) (i|we) (help|do|assist)|\bhelp you with\b|\b(do|are|did|would) you (need|looking|interested|want|like to (schedule|book|get))|\bneed (a |an |some )?(service|help|quote|estimate|work|movers?)\b|\bwhy\b|\blooking for\b[^.!]*\?|\bwhat('?s| is) (this|it) (about|for|regarding)\b|\bwhat (do you|are you) (need|interested|looking)|\bquestions? (i|we) can answer|\b(a|any|your) project\b|\b(en )?qu[eé] (le |te |les )?(puedo|podemos) (ayudar|servir)|\bc[oó]mo (le |te |les )?(puedo|podemos) ayudar|\bpor qu[eé]\b|\bnecesita\b|\bbusca(ndo)?\b/i.test(
    String(body || ''),
  );
/** Our one line to that question (Thomas approved the wording in the 12-15 bot review). */
export const AD3_NOT_A_CUSTOMER = 'Not a customer, I make flyers for local businesses. Making you a few from your ad now.';
export const AD3_NOT_A_CUSTOMER_ES = 'No soy cliente, hago volantes para negocios locales. Le estoy haciendo unos con su anuncio.';

/**
 * Text 2 when their answer asked who this is: the name first, then the warm-up question (Thomas,
 * 2026-12-11, Peron Tree Service: "Yes who's asking" went unanswered, so the bot later blurted out who
 * we are and pitched in one text). First name only, never a company name.
 * @param {string} text @param {string | null | undefined} from @param {string | null | undefined} owner @param {{ spanish?: boolean }} [o]
 */
export const withName = (text, from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || 'Thomas';
  return `${spanish ? `Soy ${name}.` : `It's ${name}.`} ${text}`;
};

/**
 * Who we are, when their yes asked who this is in Facebook Campaign 3.0 (Thomas, 2026-12-15, Faithful Hands
 * Garage Door Service: "who is this" got nothing back, then the examples text, which "doesn't make any sense").
 * His words for "who is this": "I'm Thomas, I make content for businesses." First name only, never a company.
 * @param {string | null | undefined} from @param {string | null | undefined} owner @param {{ spanish?: boolean }} [o]
 */
export const whoWeAre = (from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || 'Thomas';
  return spanish ? `Soy ${name}, hago contenido para negocios.` : `I'm ${name}, I make content for businesses.`;
};

/** Where text 1 said their ad is, as that text writes it. @param {unknown} question */
const adPlace = (question) => (/craigslist/i.test(String(question || '')) ? 'Craigslist' : /google maps/i.test(String(question || '')) ? 'Google Maps' : 'facebook');

/**
 * Their answer to "Is this ...?" asked back whether we are someone they expect ("Is this Michael?",
 * California Custom Electric, 2026-12-12): our first name, then the same question again. Once only.
 * @param {string} question text 1 as sent @param {string | null | undefined} from @param {string | null | undefined} owner @param {{ spanish?: boolean }} [o]
 */
export const askAgain = (question, from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || 'Thomas';
  const where = adPlace(question);
  const again = isAdAskNoPicture(question)
    ? spanish
      ? AD_FIRST_TEXT_NO_PICTURE_ES
      : 'Do you have an ad on Craigslist?'
    : isAdAsk(question)
      ? spanish
        ? `¿Es este su anuncio de ${where}?`
        : `Is this your ${where} ad?`
      : String(question || '').trim();
  return `${spanish ? `No, soy ${name}.` : `No, it's ${name}.`} ${again}`;
};

/** A first answer that only says they don't follow ("?", "what", "huh", "which ad"), Mobile Mechanic,
 *  2026-12-14: "?" to "Hey, is this your Craigslist ad?" went to a person. They get ONE text that says
 *  who we are and asks again (confusedAgain); a second one still goes to a person. */
// "Hi", "Why", "Looks good?" (Mobile Mechanic, ++AFFORDABLE LANDSCAPING and COMPLETE LANDSCAPE SERVICE,
// 2026-12-15) said neither yes nor no and went to a person: they get the same one re-ask.
export const CONFUSED =
  /^[\s?!.¿¡]*$|^\W*(what|what ad|which ad|what do you mean|wdym|huh|hm+|hi+|hello|hey|hola|buenas|why|por qu[eé]|looks good|no veo nada|qu[eé]|cu[aá]l anuncio|qu[eé] anuncio)\W*$/i;

/**
 * Our one text to a confused first answer: an ad campaign names where the ad is and its title (the ad
 * picture goes again with it); "I know them" says our name and asks again. Wording from the Campaign
 * 3.0 test page (2026-12-14).
 * @param {string} question text 1 as sent @param {string} business @param {string | null | undefined} from @param {string | null | undefined} owner @param {{ spanish?: boolean }} [o]
 */
export const confusedAgain = (question, business, from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || 'Thomas';
  if (!isAdAsk(question)) return withName(String(question || '').trim(), from, owner, { spanish });
  if (adPlace(question) === 'Google Maps') {
    // A Google Maps lead has no ad title: we name the business as the listing does.
    const biz = shortName(business, 60);
    return spanish ? `Soy ${name}. Vi su negocio en Google Maps, ${biz}. ¿Es suyo?` : `It's ${name}. I saw your business on Google Maps, ${biz}. Is that yours?`;
  }
  const where = adPlace(question) === 'Craigslist' ? 'Craigslist' : 'Facebook';
  const ad = shortName(business, 60);
  return spanish ? `Soy ${name}. Vi su anuncio en ${where}, el que dice "${ad}". ¿Es suyo?` : `It's ${name}. I saw your ad on ${where}, the one that says "${ad}". Is that yours?`;
};

/** The Facebook ad campaign (Thomas, 2026-12-12), next to "I know them": text 1 is a picture of the
 *  business's own Facebook ad (lib/adPicture.js) with his question, "facebook" in lower case. When they
 *  say it is theirs, text 2 says animated words would help that ad and asks to send examples, with the
 *  stop line (Thomas: it goes where the service is offered); the bot sends the three videos on their
 *  yes (leadfinder/botprompts.py FB_AD). Fixed wording. */
export const AD_FIRST_TEXT = 'Hey, is this your facebook ad?';
export const AD_FIRST_TEXT_ES = '¿Es este su anuncio de facebook?';
export const AD_OFFER_TEXT =
  "Nice. That ad would really grab attention with some animated words on it. I make animated flyers for businesses. Mind if I send you a few examples? (if you say stop, I'll leave you alone)";
export const AD_OFFER_TEXT_ES =
  'Qué bien. Ese anuncio llamaría mucho la atención con unas palabras animadas. Hago volantes animados para negocios. ¿Le puedo mandar unos ejemplos? (si dice alto o stop, lo dejo en paz)';
/** True for text 1 of any ad campaign as sent (a Craigslist lead's names Craigslist, a Google Maps lead's Google Maps). @param {unknown} wording */
export const isAdAsk = (wording) =>
  /is this your (facebook|craigslist|google maps) ad\?|es este su anuncio de (facebook|craigslist|google maps)|do you have an ad on craigslist\?|tiene un anuncio en craigslist/i.test(
    String(wording || ''),
  );
/** Text 1 to a Craigslist lead whose ad has no picture to send (Thomas, 2026-12-16: "is this your Craigslist
 *  ad?" with no ad shown "makes no sense"). His wording. */
export const AD_FIRST_TEXT_NO_PICTURE = 'Hey, do you have an ad on Craigslist?';
export const AD_FIRST_TEXT_NO_PICTURE_ES = '¿Tiene un anuncio en Craigslist?';
/** Text 1 to a Google Maps lead (Thomas, 2026-12-31: "Hey, is this your Google Maps ad?" instead of the
 *  Facebook question). His wording. Always words only: these leads have a listing, no ad picture. */
export const MAPS_FIRST_TEXT = 'Hey, is this your Google Maps ad?';
export const MAPS_FIRST_TEXT_ES = '¿Es este su anuncio de Google Maps?';
/** True for that no-picture question. @param {unknown} wording */
export const isAdAskNoPicture = (wording) => /do you have an ad on craigslist\?|tiene un anuncio en craigslist/i.test(String(wording || ''));
/** The campaigns a first text can start (leads.campaign; null is the usual one). */
export const AD_CAMPAIGN = 'fbad';

/** Facebook Campaign 2.0 (Thomas, 2026-12-14; the first one's text 2 lost 82%): text 1 is the same picture
 *  of their own ad and question, but a Craigslist lead's names Craigslist (adFirstText). When they say it
 *  is theirs, text 2 is his wording, exactly, with ONE example video (the Poster, AD2_EXAMPLE); a yes to
 *  its phone question puts the number we text on the flyer, and the bot goes on with the order. */
export const AD2_CAMPAIGN = 'fbad2';
export const AD2_OFFER_TEXT =
  "I want to make this ad pop for you. I make animated flyers for businesses, here's an example. I'd love to make one for you and your business. Would this be a good phone number to put on it? (if you say stop, I'll leave you alone)";
export const AD2_OFFER_TEXT_ES =
  'Quiero que este anuncio llame la atención. Hago volantes animados para negocios, aquí tiene un ejemplo. Me encantaría hacerle uno para usted y su negocio. ¿Este sería un buen número de teléfono para ponerle? (si dice alto o stop, lo dejo en paz)';
/** The one example that goes with that text 2: the Poster video (the first of the three). */
export const AD2_EXAMPLE = 'intro-1.mp4';

/** Facebook Campaign 3.0 (Thomas, 2026-12-14): the same text 1. When they say the ad is theirs, text 2
 *  says a flyer is being made (AD3_HOLD_TEXT, his OK 5:43 PM) and a run makes three Animated flyers for
 *  THEIR business from their ad, each stamped SAMPLE (leadfinder/samples.py). About ten minutes later text
 *  3 carries the three with AD3_SAMPLES_TEXT and the stop line; the bot then takes the order. Flyers for
 *  a business that has not paid are made only here, only after their yes, and always stamped. */
export const AD3_CAMPAIGN = 'fbad3';
/** Facebook Campaign 5.0 (Thomas, 2026-12-16): the same as 3.0 (their yes gets three sample flyers), with its own
 *  Results funnel and Bottleneck history; the auto "I know them" sends it. 3.0 stays so its leads keep their funnel. */
export const AD5_CAMPAIGN = 'fbad5';
/** Facebook Campaign 6.0 (Thomas, 2026-12-31): text 1 the same as 5.0; their yes gets his recorded voice message
 *  (VOICE_FILE, an audio clip in a picture text) at once; from there the bot texts in words only and takes
 *  the order. No sample flyers and no example videos. The recording is in English, so a Spanish
 *  conversation gets the offer in words (VOICE_OFFER_ES). */
export const AD6_CAMPAIGN = 'fbad6';
/** Campaigns that send the three sample flyers on a yes. @param {unknown} campaign */
export const isSamplesCampaign = (campaign) => campaign === AD3_CAMPAIGN || campaign === AD5_CAMPAIGN;
/** The recording, in public/examples: MP3, under 600 KB (Telnyx: the most every phone company takes). */
export const VOICE_FILE = 'voice-1.mp3';
/** The words that go with it. They ask the question too, because not every phone plays an audio clip. The bot
 *  (VOICE_OFFER in leadfinder/textbot.py) and the Results funnel (AD6_POINTS) know the text by "make ... for your business?". */
const VOICE_ASK = "Here's a quick voice message. Want me to make an animated flyer for your business? (if you say stop, I'll leave you alone)";
export const VOICE_TEXT = `Nice. ${VOICE_ASK}`;
/** The offer in words alone: the recording could not be delivered, or they write in Spanish. */
export const VOICE_OFFER = "I make animated flyers for businesses. Want me to make one for your business? (if you say stop, I'll leave you alone)";
export const VOICE_OFFER_ES = 'Hago volantes animados para negocios. ¿Quiere que le haga uno para su negocio? (si dice alto o stop, lo dejo en paz)';
/** Text 2 of Campaign 6.0 to their yes. `line` answers what they asked with it ("who is this?"), and goes first.
 *  @param {{ spanish?: boolean, line?: string }} [o] */
export const voiceWords = ({ spanish = false, line = '' } = {}) => {
  if (spanish) return `${line || 'Qué bien.'} ${VOICE_OFFER_ES}`;
  return line ? `${line} ${VOICE_ASK}` : VOICE_TEXT;
};
/** Where the phone company fetches the recording. */
export const voiceMessage = () => {
  const own = appUrl({ self: true });
  return `${own.startsWith('https://') ? own : LIVE.app}/examples/${VOICE_FILE}`;
};
/** True when what went with a text is the voice message. @param {unknown} pictures */
export const isVoice = (pictures) => /\/voice-\d+\.mp3/.test(JSON.stringify(pictures || ''));
export const AD3_SAMPLES_TEXT = "I made this flyer for you. Which of the 3 do you like best? If you say stop, I'll leave you alone.";
export const AD3_SAMPLES_TEXT_ES = 'Le hice este volante. ¿Cuál de los 3 le gusta más? Si dice alto o stop, lo dejo en paz.';
/** When the three could not be made: the three made-up examples instead, so nobody waits for nothing. */
export const AD3_FALLBACK_TEXT =
  "Here are a few I've made for other businesses. I'd make yours the same way. Which of these do you like best? (if you say stop, I'll leave you alone)";
export const AD3_FALLBACK_TEXT_ES = 'Aquí tiene unos que hice para otros negocios. El suyo lo haría igual. ¿Cuál de estos le gusta más? (si dice alto o stop, lo dejo en paz)';
/** Where a lead's own sample flyers are served for Twilio (app/api/sample). */
export const SAMPLE_PATH = '/api/sample/';
/** The ad campaigns (all start with a picture of the lead's own ad). @param {unknown} campaign */
export const isAdCampaign = (campaign) => campaign === AD_CAMPAIGN || campaign === AD2_CAMPAIGN || campaign === AD6_CAMPAIGN || isSamplesCampaign(campaign);
/** Text 1 of an ad campaign for a lead from this place ('craigslist', 'maps', or anything else for Facebook).
 *  `picture` false: no picture of their ad goes with it (only a Craigslist lead's can go without one).
 *  @param {string} platform @param {boolean} [spanish] @param {boolean} [picture] */
export const adFirstText = (platform, spanish = false, picture = true) => {
  if (platform === 'maps') return spanish ? MAPS_FIRST_TEXT_ES : MAPS_FIRST_TEXT;
  const cl = platform === 'craigslist';
  if (cl && !picture) return spanish ? AD_FIRST_TEXT_NO_PICTURE_ES : AD_FIRST_TEXT_NO_PICTURE;
  if (spanish) return cl ? '¿Es este su anuncio de Craigslist?' : AD_FIRST_TEXT_ES;
  return cl ? 'Hey, is this your Craigslist ad?' : AD_FIRST_TEXT;
};
/** Where a lead's ad picture is served for Twilio (app/api/adpic). Not one of our examples. */
export const AD_PICTURE_PATH = '/api/adpic/';
/** True when the pictures sent with a text include our examples (not only the lead's own ad picture or the voice message). @param {unknown} pictures */
export const sentExamples = (pictures) => {
  const list = Array.isArray(pictures) ? pictures : pictures && pictures !== 'null' ? [pictures] : [];
  return list.some((p) => !String(p).includes(AD_PICTURE_PATH) && !isVoice(p));
};

/** The three Animated examples that go with the bot's pitch after the warm-up (with text 2 before 2026-12-12): short videos of the made-up Dunkwell Pool
 *  Care flyer, one per look, about 300 KB each (1 Poster "Word roll", 2 Card "Caught on camera",
 *  3 Tape "Handheld drop and stamp"). The files come with the new flyer looks (Make higher quality
 *  flyers). Same addresses as examplePictures. */
export const INTRO_PICTURES = ['intro-1.mp4', 'intro-2.mp4', 'intro-3.mp4'];
export const introPictures = () => {
  const own = appUrl({ self: true });
  const app = own.startsWith('https://') ? own : LIVE.app;
  return INTRO_PICTURES.map((n) => `${app}/examples/${n}`);
};

/** The examples that go out with text 2 (Thomas, 2026-12-11): the same three Animated videos, so
 *  the bot offers three animations and the lead answers first, second or third. A still Quality
 *  flyer is offered only when they ask. */
export const examplePictures = introPictures;

/** Text 2, sent when they answer text 1, with the three examples. Thomas's wording (2026-12-07):
 *  a first name, no company, no link, no price. The price comes last, when the order is taken.
 *  from: whoever sent text 1. owner: whose lead it is, used when the bot sent text 1 itself.
 *  With neither, the first name in TEXT_SENDER (Thomas). */
export const afterHello = (from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || COMPANY();
  if (spanish) return `Soy ${name}, hablamos por teléfono sobre sus anuncios. Aquí tiene tres ejemplos de lo que hacemos. ¿Cuál estilo le gusta más? ${STOP_LINE_ES}.`;
  return `It's ${name}, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best? ${STOP_LINE}.`;
};

/** Text 1 to a business that said yes to texts on a call, since 2026-12-24 (Thomas chose it after the
 *  carriers rejected our 10DLC campaign, code 806): a yes on a call for marketing texts must be confirmed
 *  by one text they answer YES to (double opt-in). Nothing else goes to the number until that YES, no
 *  nudges either. The same words are on the public page wrightaisolutions.org/sms (SMS_CONFIRM_ASK in
 *  site/lib/smsWords.js) and in the campaign registered at Telnyx: change all three together.
 *  CONFIRM_ASK in leadfinder/textbot.py is the same. (Before: hello() above, "Hey is this ...?", whose
 *  stored answers still work.) */
export const CONFIRM_ASK = `Wright AI Solutions: Thanks for talking with us. Reply YES to get flyer examples, order updates and offers by text. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
export const CONFIRM_ASK_ES =
  'Wright AI Solutions: Gracias por hablar con nosotros. Responda YES (o SI) para recibir ejemplos de volantes, avisos de su pedido y ofertas por texto. La frecuencia varía. Pueden aplicar cargos de mensajes y datos. Responda STOP para cancelar, HELP para ayuda.';
export const confirmAsk = ({ spanish = false } = {}) => (spanish ? CONFIRM_ASK_ES : CONFIRM_ASK);
/** True for a stored confirmation request (text 1 since 2026-12-24). @param {string | null | undefined} wording */
export const isConfirmAsk = (wording) => /^Wright AI Solutions: (?:Thanks for talking with us|Gracias por hablar con nosotros)\./.test(String(wording || ''));

/** What their YES to the confirmation gets: the registered welcome, word for word, then Thomas's text 2
 *  with the three examples (afterHello without its stop line: the welcome already carries STOP and HELP). */
export const CONFIRM_WELCOME =
  "Wright AI Solutions: You're in. We'll text flyer examples, order updates and offers. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.";
const CONFIRM_WELCOME_ES =
  'Wright AI Solutions: Listo. Le enviaremos ejemplos de volantes, avisos de su pedido y ofertas. La frecuencia varía. Pueden aplicar cargos de mensajes y datos. Responda HELP para ayuda, STOP para cancelar.';
/** @param {string | null | undefined} from @param {string | null | undefined} [owner] @param {{ spanish?: boolean }} [o] */
export const afterConfirm = (from, owner, { spanish = false } = {}) => {
  const name = firstName(from) || firstName(owner) || firstName(process.env.TEXT_SENDER || 'Thomas') || COMPANY();
  if (spanish) return `${CONFIRM_WELCOME_ES} Soy ${name}, hablamos por teléfono sobre sus anuncios. Aquí tiene tres ejemplos de lo que hacemos. ¿Cuál estilo le gusta más?`;
  return `${CONFIRM_WELCOME} It's ${name}, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best?`;
};

/** An answer to text 1 that means "not me": a person reads it and nothing more is sent. */
export { isSpanish };

export const saysNo = (body) =>
  /^(no|no soy|no soy yo|numero equivocado|persona equivocada|numero incorrecto|se equivoco|nope|nah|n|no sorry|sorry no|not me|no its not|no it isnt|wrong number|wrong person|you have the wrong number|not the owner|im not the owner)$/.test(
    String(body || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z ]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );

/** The fine print that makes their YES count as written permission. It stays in the same text as
 *  the question: a YES only agrees to what the text told them. */
export const FINE_PRINT = "(You're agreeing to marketing texts from us, some automated. Not required to buy. Msg & data rates may apply. STOP to opt out.)";

/** What they get right after their YES. Fixed wording, no AI. It ends with a question, so the next
 *  thing they do is answer it, and carries the "how often" line the first text has no room for. */
export const afterYes = ({ spanish = false } = {}) =>
  spanish
    ? `Perfecto. Esto es lo que hacemos: ${SITE} Con su código ${CODE} los volantes salen desde $${LOWEST}. Échele un vistazo y dígame cuál estilo le gusta más. ${STOP_LINE_ES}`
    : `Perfect. Here's what we make: ${SITE} Your promo code ${CODE} gets flyers from $${LOWEST}. ` + `Take a look and tell me which style you like best. ${STOP_LINE}`;

/** A whole-message yes: "YES", "Yes.", "yes please", "ya", "send them", "go ahead".
 *  Not "yes but call me first": anything with more in it is read by a person. */
export const saysYes = (body) =>
  /^(si|claro|claro que si|dale|por favor|si por favor|si gracias|si mandelos|mandelos|mandemelos|envielos|adelante|esta bien|esta bien gracias|yes|y|ya|yea|yep|yeah|yup|yes sir|ok|okay|k|kk|sure|sure thing|ok sure|okay sure|for sure|absolutely|definitely|please do|go ahead|sounds good|yes please|yes thanks|yes thank you|yes you can|(yes |ya |yeah |sure |ok |okay |please )?send (them|it|em)( over)?( please)?)$/.test(
    String(body || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z ]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );

/** After a lead said the ad is not theirs, only an explicit yes or a question about buying counts as interest
 *  (Elite Handyman, 2026-12-16: "Not me", then "Who is this", then "Gotcha" got the three sample flyers).
 *  "Gotcha", "ok", "k", "thanks", "who is this" are not interest.
 * @param {string} body */
export const explicitInterest = (body) =>
  /\b(yes|yeah|yea|yep|yup|sure|si|claro|interested|interesado|send (them|it|me|some|a few)|show me|let me see|go ahead|sounds good|i'?d like|i would like|how much|price|cost|cuanto|what do you (offer|make|do|charge))\b/.test(
    String(body || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z' ]/g, ' ')
      .replace(/\s+/g, ' '),
  );

/** A plain "yes, that's us" to "Is this <business>?": "Yes.", "Yes it is", "yep this is", "speaking",
 *  "correct", "sí, soy yo". The whole message and nothing else, so it needs no AI reading and the intro
 *  goes out the moment it arrives (Thomas, 2026-12-11: Niki waited 6 minutes for a bot run). Anything
 *  more ("yes who is this?", "yes but we're closed") still goes to the AI.
 * @param {string} body */
export const confirmsItIsThem = (body) =>
  /^(?:(?:yes|yess|yesss|yeah|yea|ya|yep|yup|yes sir|yes maam|yes mam|correct|thats right|that is right|si|claro)(?: (?:it is|this is|its|it is indeed|indeed|this is it|thats us|that is us|this is they|we are|it sure is|sir|maam|speaking|correct|thats correct|you got it|you got em|soy yo|es|somos nosotros|si))?|(?:this is|it is|its|speaking|this is she|this is he|thats us|that is us|thats me|this is me|you got it|you got em|correct|soy yo|si es|es correcto|somos nosotros))$/.test(
    String(body || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/['’]/g, '')
      .replace(/[^a-z ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
