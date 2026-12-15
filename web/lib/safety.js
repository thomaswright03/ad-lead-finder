import { PRICE_LIST } from './prices.js';

// The fixed rules every text passes through, with no AI involved: who asked to stop, which
// replies a person must read, and which wording must never go out. The stop-request rules are the
// ones the Kaizen bot uses (its lib/safety.ts), kept word for word so both bots agree on what
// "stop" means. A conversation here is a list of { direction: 'in' | 'out', body, created_at }.

// ---------------------------------------------------------------------------
// Stop requests
//
// Found 2026-11-12 (evaluation S01): of about 50 leads who asked the bot to
// stop in everyday words ("please remove me from your contact list", "leave
// me alone", "Stop texts", "revoke"), the old rules caught fewer than 20, and
// three of the missed ones were later sent follow-up nudges. Biased toward
// catching too much: treating a borderline message as a stop request costs a
// lead we'd have had to win back anyway, while missing a real one is a
// compliance problem (47 CFR 64.1200(a)(10): a request to stop in any
// reasonable words must be honored).
// ---------------------------------------------------------------------------

/** Whole-message keywords the SMS company itself acts on: it blocks the
 * number and sends its own "you have been opted out" reply, so the bot must
 * not send a second confirmation for these (see isCarrierOptOutKeyword).
 * Deliberately NOT matched as a prefix/substring: "cancel my service" must
 * NOT silently opt someone out of texts when what they actually want is a
 * human to process a service cancellation (see the "service cancellation
 * request" escalation pattern below). */
const CARRIER_OPT_OUT_KEYWORDS = ['stop', 'stopall', 'stop all', 'unsubscribe', 'cancel', 'end', 'quit', 'revoke', 'opt out', 'optout', 'opt-out'];

/** Other whole-message replies that mean the same thing. */
const OTHER_OPT_OUT_KEYWORDS = [
  'unsub',
  'remove',
  'remove me',
  'remove please',
  'please remove',
  'pls remove',
  'plz remove',
  'stop it',
  'stop now',
  'stop please',
  'stop pls',
  'stop plz',
  'pls stop',
  'plz stop',
  'stop stop',
  'stop texting',
  'stop texts',
  'stop txt',
  'stop msg',
  'no thanks stop',
  'not interested stop',
  'do not text',
  'dont text',
  "don't text",
  'do not contact',
  'dont contact',
  "don't contact",
  'no more please',
  'no more pls',
  // The audit, 2026-12-15: "Blocked" went to Needs you and the number stayed textable.
  'blocked',
  'block',
  'you are blocked',
  "you're blocked",
  'youre blocked',
  'no more thanks',
  'no more thank you',
  'no more texts please',
];

// "stop by Tuesday", "stop in", "stop over": a visit, not a stop request.
const STOP_VISIT = String.raw`(?!\s+(?:by|in|at|over|on|for|here|there|and\s+(?:see|get|grab|pick|drop|look)|the\s+(?:service|pickup|pickups|truck|bin|bins|trash|recycling|delivery|order|contract))\b)`;

/** Right before the end of the text or of a clause: punctuation, an emoji,
 * or nothing. Patterns that use it need the "u" flag. */
const CLAUSE_END = String.raw`(?=\s*(?:[^\p{L}\p{N}\s]|$))`;

/** "don't text me before 9am", "don't text me right now", "at 10:30 at
 * night", "for a few weeks": about when to text, not whether. Sixth review:
 * "at 7am" and "at 10 pm" are times too. */
const NOT_ABOUT_WHEN = String.raw`(?!\s+(?:before|after|until|till|til|during|between|while|when|if|unless|yet|today|tonight|so\s+(?:early|late)|this\s+(?:early|late|morning|afternoon|evening|week)|right\s+now|in\s+the\s+(?:morning|evening|afternoon)|at\s+(?:night|work|\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m)?)|on\s+(?:weekends?|sundays?|saturdays?|holidays?)|tomorrow|for\s+(?:a\s+(?:few|couple|while|bit)|\d+|the\s+next|now))\b)`;

/** Words that start a new thought after "remove me" or "go away" when the
 * lead didn't type a comma: "Remove me I'm not interested", "go away we
 * already have service". */
const NEW_THOUGHT = String.raw`(?:i|i'm|im|i've|ive|i'd|we|we're|were|we've|not|no|nope|never|or|stop|don't|dont|do\s+not|already|please|pls|plz|now|asap|thanks|thank|thx|ty|wrong|this\s+is|it'?s|its|lol|bye)\b`;

/** Before "go away": not said of something else, as in "Will the smell just
 * go away?", "so the late fee will just go away?" or "do the old cans just
 * go away or do I call WM?" (sixth review). That is "will", "does", "can"
 * and the like (or "'ll") up to six words before it in the same clause,
 * with none of US_OR_ME right before that word or between. Still a stop:
 * "can you just go away", "I wish you would just go away", "what do I have
 * to do to make you go away", "can the bot just go away". */
const US_OR_ME = String.raw`(?:you|u|ya|y'?all|i|we|bot|robot|ai|company|texts?|messages?)`;
const NOT_SAID_OF_IT = String.raw`(?<!(?:\b(?<!\b${US_OR_ME}\s+)(?:will|would|does|do|did|can|could|should|might|may)|(?<!\b${US_OR_ME})'ll)\s+(?:(?!(?:${US_OR_ME}|not)\b)[\w'-]+\s+){0,6})`;

// What a lead asks to be taken off: "your contact list", "this text chain",
// "marketing", "any further communications". Not "autopay", "the schedule",
// "the account" or "the waitlist", which are about the service.
const LIST_NOUN = String.raw`(?:lists?|texts?|texting|txts?|messages?|messaging|msgs?|contacts?|database|system|chain|thread|group|marketing|follow[\s-]?ups?|outreach|sms|campaigns?|number|communications?|notifications?|alerts?|calls?)`;
const OFF_THE_LIST =
  String.raw`(?:` +
  // The end of the text or of a clause: "remove me", "Remove me, thanks",
  // "Can you remove me?", "Please remove me 🙏".
  String.raw`\s*(?:[^\p{L}\p{N}\s]\s*)*$|\s*[,;:]|\s+[-–—]+\s` +
  // "remove me please", "take me off now"
  String.raw`|\s+(?:please|pls|plz|now|asap|thanks|thank|thx|ty|immediately|already|too)\b` +
  // "take me off this", "remove me from here", "unsubscribe from all", but
  // only right before the end of a clause: not "take me off autopay for this
  // month".
  String.raw`|\s+(?:(?:from|off)\s+(?:of\s+)?|of\s+)?(?:this|here|there|all|everything|it)${CLAUSE_END}` +
  // "your contact list", "this text chain", "any further communications"
  String.raw`|\s+(?:(?:from|off)\s+)?(?:of\s+)?(?:(?:your|the|this|these|all|ur|any|future|further|my|our|that|y'?all'?s)\s+)*(?:[\w'-]+\s+){0,3}?${LIST_NOUN}\b` +
  String.raw`)`;

const UNSUBSCRIBE = String.raw`unsu(?:bs?|s)c?ri(?:be|bed|bing)`;
const DONT_TEXT = String.raw`(?:don'?t|dont|do\s+not|quit|no\s+more)\s+(?:ever\s+)?(?:(?:call|calling|email|emailing)\s+(?:or|and|&|n|nor|\/)\s+)?(?:text|texting|txt|txting|message|messaging|msg|contact|contacting|bother|bothering|spam|spamming|harass|harassing)`;

/** Matched anywhere in the message (after normalizing apostrophes, case and
 * spacing). */
const OPT_OUT_PHRASES = [
  new RegExp(String.raw`\b(?:please|pls|plz|kindly)\s+stop\b${STOP_VISIT}`),
  /\b(?:stop|quit)\s+(?:the\s+|these\s+|all\s+|your\s+|with\s+the\s+)?(?:text|texts|texting|txt|txts|txting|messag(?:e|es|ing)|msg|msgs|sms)\b/,
  // "stop sending me texts", "stop contacting me", "stop calling and texting me"
  /\b(?:stop|quit)\s+(?:sending\s+(?:me|us|texts?|messages?|these|this|those|them|stuff)|contacting|calling|bothering|spamming|harassing|pestering|hounding|nagging|soliciting|reaching\s+out|following\s+up|checking\s+in|blowing\s+up)\b/,
  // "quit bugging me", but not "my HOA won't stop bugging me about the bins"
  // (fourth review).
  /(?<!\b(?:won'?t|wont|doesn'?t|don'?t|didn'?t|never|keeps?|always)\s+)\b(?:stop|quit)\s+bugging\s+(?:me|us)\b/,
  // "knock it off", "buzz off" (fourth review). Sixth review: "knock it
  // off" only as a command, at the start or after "please", "just" and the
  // like, or "knock it off with the texts", and not "can you knock it off?"
  // about a late fee or "the raccoons always knock it off".
  new RegExp(
    String.raw`(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|just|now|seriously|ok|okay|so|and|dude|man|lol|omg|guys|y'?all)\s+)knock\s+it\s+off(?:${CLAUSE_END}|\s+(?:already\b|${NEW_THOUGHT}))|\bknock\s+it\s+off\s+with\s+(?:the\s+|these\s+|your\s+|all\s+(?:the|these|your)\s+)?(?:texts?|txts?|texting|messages?|msgs?|spam|calls?)\b`,
    'u',
  ),
  /\bbuzz\s+off\b/,
  // "Please if you are not looking for services stay out of my messages please" (the audit, 2026-12-15)
  /\b(?:stay|keep)\s+out\s+of\s+my\s+(?:messages|texts|phone|inbox|dms?)\b/,
  /\b(?:i'?m|i\s+am)\s+blocking\s+(?:you|u|this\s+number)\b|\b(?:i\s+)?blocked\s+(?:you|u|this\s+number|your\s+number)\b/,
  /^stop\s+wasting\b/,
  // "don't text me", "do not call or text this number", "Please DO NOT
  // TEXT.", but not "don't text me before 9am", "don't text and drive",
  // "don't email me, text me instead" or "they don't text".
  new RegExp(String.raw`\b${DONT_TEXT}\s+(?:me|us|this\s+(?:number|phone|cell|#)|my\s+(?:number|phone|cell|#))\b${NOT_ABOUT_WHEN}`),
  new RegExp(String.raw`(?<!\b(?:they|he|she|i|we|you|who|it|mom|dad|parents)\s+)\b${DONT_TEXT}${CLAUSE_END}${NOT_ABOUT_WHEN}`, 'u'),
  // "never text me again", but not "you never text me back"
  /\bnever\s+(?:ever\s+)?(?:text|txt|message|contact|call|bother)\s+(?:me|us)\s+(?:again|anymore|any\s+more)\b/,
  // "don't reach out to me again", "never reach out to me again"
  /\b(?:don'?t|dont|do\s+not|never)\s+(?:ever\s+)?(?:reach\s+out|contact)\s+(?:to\s+)?(?:me|us)\s+(?:again|anymore|any\s+more|ever)\b/,
  // "Please dont solicit to this phone number."
  /\b(?:don'?t|dont|do\s+not|never|stop|quit|no\s+more)\s+(?:ever\s+)?solicit/,
  // "Don't send me this AI generated spam ever again", but not "don't send
  // me a bill yet".
  /\b(?:don'?t|dont|do\s+not|never)\s+(?:ever\s+)?send\s+(?:me|us)\b[^.!?]{0,60}?\b(?:again|anymore|any\s+more)\b/,
  // "Please don't send any more of these", but not "don't send me more info
  // yet".
  new RegExp(
    String.raw`\b(?:don'?t|dont|do\s+not|never|stop|quit)\s+(?:ever\s+)?send(?:ing)?\s+(?:me\s+|us\s+)?(?:(?:any\s*more|more)\s+(?:of\s+(?:these|this|those|them|your\s+(?:texts?|messages?))|texts?|txts?|messages?|msgs?)\b|(?:these|this|those|them)${CLAUSE_END})`,
    'u',
  ),
  // "I do not want to be contacted", "I don't want any more contact from AI
  // bots", "I don't want these texts".
  /\b(?:don'?t|dont|do\s+not|never)\s+(?:want|wish)\s+(?:to\s+be\s+(?:contacted|texted|messaged|followed\s+up)|(?:any\s*more|any|further|your|these|this|those|more|the)\s+(?:contact|texts?|txts?|messages?|msgs?|sms|calls?\s+or\s+texts?)|(?:you|anyone|y'?all)\s+to\s+(?:contact|text|message)\s+(?:me|us))\b/,
  // "I don't want to receive sms messages", "I do not wish to get texts",
  // but not "I don't want to get texts at work" (fourth review).
  new RegExp(
    String.raw`\b(?:don'?t|dont|do\s+not|never)\s+(?:want|wish)\s+to\s+(?:receive|get)\s+(?:any\s*more\s+|any\s+|these\s+|your\s+|the\s+|more\s+|further\s+)?(?:sms\s+|text\s+)?(?:texts?|txts?|messages?|msgs?|sms)\b${NOT_ABOUT_WHEN}`,
  ),
  // "please don't message again", "do not text again" (fourth review), but
  // not "we just don't bother anymore" (sixth review).
  new RegExp(
    String.raw`(?<!\b(?:they|he|she|i|we|you|who|it|people|folks|neighbou?rs?|everyone|everybody|nobody|most)\s+(?:(?:just|really|honestly|usually|generally|normally|typically|even|actually|kinda|basically|also|still|simply)\s+)?)\b${DONT_TEXT}\s+(?:me\s+|us\s+)?(?:ever\s+)?(?:again|anymore|any\s+more)\b${NOT_ABOUT_WHEN}`,
  ),
  /\b(?:don'?t|dont|do\s+not)\s+need\s+to\s+(?:contact|text|message)\s+(?:me|us)\s+(?:anymore|any\s+more|again)\b/,
  /\bno\s+more\s+(?:texts?|texting|txts?|txting|text\s+messages?|messages?|messaging|msgs?|sms|contact|contacting|calls?\s+or\s+texts?)\b/,
  // "No further contact please", "enough with the texts", "I'd rather not
  // hear from you guys again", "kindly refrain from texting me" (third
  // review). Fourth review: only as a request ("no further contact", not
  // "there's no further contact info"; "enough of your texts", not "is 65
  // gal big enough your texts said"), only about us and only about whether
  // to text, not when ("I'd rather not be texted before 9am").
  /(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|want|and|so|just|request|requesting)\s+)no\s+further\s+(?:texts?|texting|txts?|text\s+messages?|messages?|messaging|msgs?|sms|contact|contacting|communications?)\b/,
  /(?:\benough\s+(?:with|of|already\s+with)\s+|(?:^|[.!?,;:]\s*)enough\s+)(?:the|these|your|this|all\s+(?:the|these|your))\s+(?:texts?|txts?|text\s+messages?|messages?|msgs?|texting|spam)\b/,
  new RegExp(
    String.raw`\b(?:i'?d|i\s+would|we'?d|we\s+would)\s+(?:rather|prefer)\s+(?:not\s+(?:to\s+)?(?:hear\s+from\s+(?:you|u|ya|y'?all|your|any\s+of\s+you|anyone|this|these)\b|be\s+(?:texted|contacted|messaged)\b(?!\s+by\s+(?:phone|call|email|mail))|(?:get|receive)\s+(?:any\s*more\s+|more\s+|these\s+|your\s+)?(?:texts?|messages?)\b)|(?:you|u)\s+(?:not|didn'?t|did\s+not|don'?t|do\s+not)\s+(?:text|message|contact)\s+(?:me|us)\b)${NOT_ABOUT_WHEN}(?!\s+(?:at|on|during)\s+(?:work|weekends?|night))`,
  ),
  /\brefrain\s+from\s+(?:(?:calling|emailing)\s+(?:or|and|&|\/)\s+)?(?:texting|txting|messaging|contacting|reaching\s+out|sending\s+(?:me|us)\s+(?:any\s*more\s+|more\s+)?(?:texts?|messages?))\b/,
  new RegExp(String.raw`\btake\s+(?:me|us|my\s+(?:number|name|phone|info|information|contact)|this\s+number)\s+off${OFF_THE_LIST}`, 'u'),
  new RegExp(String.raw`\b(?:remove|delete|unenroll|unenrol)\s+(?:me|us)${OFF_THE_LIST}`, 'u'),
  // Not "remove this cell number from the account" or "remove my number
  // and use my email" (sixth review).
  /\b(?:remove|delete|unsubscribe|unenroll|unenrol)\s+(?:my\s+(?:number|phone|info|information|contact|cell|details)|this\s+(?:phone\s+|cell\s+)?number)\b(?!\s+(?:from\s+(?:the|our|my|this|their)\s+account|and\s+(?:use|add|put|text|call|replace))\b)/,
  // "Please remove me from your records", "delete me from your phone", "take
  // my number out of your phone" (fourth review). "phone" and "records" only
  // here, after "your": not "get off the phone" or "off the record".
  // Sixth review: "get" only with "out of", not "can you get my info from
  // your records?".
  /\b(?:(?:remove|delete|erase|take)\s+(?:me|us|my\s+(?:number|phone\s+number|cell(?:\s+number)?|info|information|name|contact(?:\s+info)?|details)|this\s+(?:phone\s+|cell\s+)?number)\s+(?:from|out\s+of)|get\s+(?:me|us|my\s+(?:number|phone\s+number|cell(?:\s+number)?|info|information|name|contact(?:\s+info)?|details)|this\s+(?:phone\s+|cell\s+)?number)\s+out\s+of)\s+(?:your|ur|y'?all'?s)\s+(?:records?|files?|phones?|cell)\b/,
  // "Remove from list", "remove from your texts"
  new RegExp(String.raw`\bremove\s+from\s+(?:(?:your|the|this|these|all|ur|any|future|further|my|our|that)\s+)*(?:[\w'-]+\s+){0,2}?${LIST_NOUN}\b`, 'u'),
  new RegExp(String.raw`\bget\s+(?:me|us|my\s+number)\s+off${OFF_THE_LIST}`, 'u'),
  // "Take me out of your system", "get my number out of your database",
  // "take my name out of your contact list". Fourth review: not "get me out
  // of the Republic system" or "take my info out of the system and re-enter
  // it": other words before the list only after "your" or "this".
  new RegExp(
    String.raw`\b(?:take|get|remove|delete|erase)\s+(?:(?:me|us|my\s+(?:number|phone|contact)|this\s+number)\s+out\s+of\s+(?:(?:your|ur|y'?all'?s|this|these)\s+(?:[\w'-]+\s+){0,2}?|(?:the|all)\s+(?:(?:text|texting|sms|contact|marketing|mailing|call|calling|phone|email)\s+)?)|my\s+(?:name|info|information)\s+out\s+of\s+(?:your|ur|y'?all'?s)\s+(?:[\w'-]+\s+){0,2}?)${LIST_NOUN}\b`,
    'u',
  ),
  // "I want off this list", "How do I get off this list?", "I'd like to be
  // taken off your list", "I want to be removed"
  new RegExp(
    String.raw`\b(?:want|wanna|get|getting|be|been)\s+(?:taken\s+)?off\s+(?:of\s+)?(?:(?:this|your|the|that|these|ur|all|any)\s+)+(?:[\w'-]+\s+){0,2}?${LIST_NOUN}\b`,
    'u',
  ),
  new RegExp(String.raw`\bbe\s+(?:removed|taken\s+off|unsubscribed|deleted)${OFF_THE_LIST}`, 'u'),
  /\bleave\s+(?:me|us)\s+alone\b/,
  // "I asked you to stop", "I already asked to be removed", "I said stop"
  new RegExp(
    String.raw`\b(?:i|we)\s+(?:already\s+|have\s+|'ve\s+|just\s+)*(?:asked|told|said|requested)\s+(?:you\s+|y'?all\s+|u\s+)?(?:already\s+)?(?:(?:to\s+)?stop\b${STOP_VISIT}|to\s+be\s+(?:removed|taken\s+off|unsubscribed)|to\s+(?:remove|unsubscribe)\s+(?:me|us)|(?:you\s+)?not\s+to\s+(?:text|contact|message))`,
  ),
  /\bwhy\s+(?:are|r)\s+(?:you|u|y'?all)\s+still\s+(?:texting|txting|messaging|contacting)\b/,
  // "unsubscribe", "unsubscribe me", "how do I unsubscribe?", but not "do I
  // need to unsubscribe from Republic first?"
  new RegExp(String.raw`\b${UNSUBSCRIBE}(?:\s+(?:me|us|my\s+number|this\s+number)\b|${OFF_THE_LIST})`, 'u'),
  // "Unsubscribe and please do not share my information", "please unsubscribe"
  new RegExp(String.raw`(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|kindly|just)\s+)${UNSUBSCRIBE}\b`),
  /\brevoke\b/,
  /\b(?:withdraw|withdrawing|rescind|rescinding|revoking)\s+(?:my\s+|all\s+|any\s+|of\s+)?consent\b/,
  // "I do not consent to these texts", "I never consented to this", but not
  // "I don't consent to auto-renewal".
  new RegExp(
    String.raw`\b(?:do\s+not|don'?t|dont|did\s+not|didn'?t|never)\s+(?:give\s+(?:my\s+|you\s+)?|gave\s+(?:my\s+|you\s+)?)?consent(?:ed)?\b(?:${CLAUSE_END}|\s+to\s+(?:(?:these|this|your|any|the|being|receiving|getting)\s+)*(?:texts?|texting|messages?|messaging|contact|contacted|texted|sms|marketing)\b|\s+to\s+(?:this|that|it)${CLAUSE_END})`,
    'u',
  ),
  /\bcease\s*(?:(?:and|&|n)\s*|-and-)desist\b|\bcease\s+(?:(?:all\s+)?(?:contact|communications?|texts?|texting|messages?|messaging))\b/,
  /\bopt\s+me\s+out\b/,
  // "how do I opt out?", "I'd like to opt-out", "opt out of these texts", but
  // not "can I opt out of recycling", "can I opt out after the first year?"
  // or "is there an opt out fee?", which are about the service.
  new RegExp(
    String.raw`\bopt(?:ing)?[\s-]?out\b(?:${CLAUSE_END}|\s+(?:please|pls|plz|now|asap|thanks|thank|thx|already)\b|\s+of\s+(?:this|that|it|all|everything)${CLAUSE_END}|\s+(?:of|from)\s+(?:(?:these|this|the|your|all|any|future|receiving|getting|further)\s+)*(?:texts?|texting|text\s+messages?|messages?|messaging|msgs?|sms|list|mailing|marketing|contact|communications?|notifications?|alerts?|outreach)\b)`,
    'u',
  ),
  // "Lose this number", "please lose my number", "not interested lose my
  // number", but not "did you lose my number?", "don't lose my number" or
  // "forget the info I sent, the address is wrong" (fourth review).
  /(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|just|and|so|kindly|interested|thanks|no\s+thanks)\s+)(?:lose\s+(?:my|this|the|our)\s+(?:number|#|digits)\b(?!\s+of\b)|lose\s+my\s+(?:info|information|contact\s+info|details)\b|erase\s+(?:my|this|our)\s+(?:number|#|digits|info|information|contact\s+info|details)\b|forget\s+(?:my|this|our)\s+(?:number|#|digits)\b(?!\s+of\b))/,
  // "Remove me I'm not interested", "can you take me off we went with WM",
  // "Not interested go away", "go away please": stop words followed by more
  // words with no punctuation (fourth review). Only before words that start
  // a new thought, so not "remove me and add my wife" or "take me off the
  // Tuesday route".
  new RegExp(
    String.raw`(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|just|interested|thanks|no\s+thanks|so|ok|okay|and|you|u|ya|can|could|would|will|kindly|to)\s+)(?:(?:remove|delete)\s+(?:me|us)|take\s+(?:me|us)\s+off)\s+${NEW_THOUGHT}`,
    'u',
  ),
  new RegExp(
    String.raw`(?:^|[.!?,;:]\s*|\b(?:please|pls|plz|just|now|interested|thanks|no\s+thanks|so|ok|okay|and|you|u)\s+)${NOT_SAID_OF_IT}go\s+away(?:${CLAUSE_END}|\s+(?:${NEW_THOUGHT}|forever\b|and\s+(?:leave|stop|don'?t|dont|never|lose)\b))`,
    'u',
  ),
  // "Put me on your do not call list", "I'm on the DNC list" (fourth review),
  // but not "Am I on your do not call list?" or "I was on the do not call
  // list but I'm interested now", which go to a person (sixth review).
  /(?<!\b(?:am\s+i|are\s+we|is\s+(?:my|this)\s+(?:phone\s+|cell\s+)?(?:number|#)|was\s+i|were\s+we|i\s+was|we\s+were)\s+(?:still\s+)?on\s+(?:your|the|a|ur)\s+)\b(?:do[\s-]not[\s-](?:call|contact|text)|dnc)\s+(?:list|registry)\b/,
  /\b(?:wrong|stop)\s+(?:person|number)[,.!\s]+(?:please\s+)?(?:stop|remove|delete)\b/,
];

// A short message with "stop" in it ("Ok stop", "STOP STOP STOP", "Stop.
// Wrong number") is a stop request, unless "stop" is part of something else:
// "stop by", "bus stop", "don't stop", "the truck didn't stop", or it's a
// question ("Or stop taking calls?").
const SHORT_STOP = new RegExp(
  String.raw`(?<!\b(?:bus|pickup|pick-up|last|first|next|truck|route|one|full|pit|the|a|my|your|our|their|this|that|every|each|don'?t|dont|do\s+not|never|not|can'?t|cant|cannot|won'?t|will\s+not|didn'?t|didnt|did\s+not|doesn'?t|doesnt|does\s+not|isn'?t|wasn'?t|wouldn'?t|couldn'?t|shouldn'?t)\s+)\bstop\b${STOP_VISIT}`,
);
const SHORT_STOP_MAX_WORDS = 4;
const LAST_WORD_STOP = new RegExp(SHORT_STOP.source.replace(String.raw`\bstop\b`, String.raw`\bstop\b(?=[^\p{L}\p{N}]*$)`), 'u');
const FIRST_WORD_STOP = new RegExp(String.raw`^[^\p{L}\p{N}]*STOP\b(?!\s+(?:BY|IN|AT|OVER|ON|FOR|HERE|THERE)\b)(?=\W+\w)`, 'u');
const POLITE_REQUEST = /^(?:can|could|will|would)\s+(?:you|u|ya|y'?all)\b/;

/** A sentence or line that is nothing but a stop request, inside a longer
 * message ("WHOA! STOP! I already have service with you", "We already have
 * service\nSTOP"), or the first or last part of one around a comma or dash
 * ("STOP, I already have trash service", "I never signed up for this,
 * stop"). Only the unambiguous words: a sentence of "cancel" or "end" in a
 * longer message can be about the service. */
const STOP_SENTENCES = [
  'stop',
  'stop it',
  'stop now',
  'stop please',
  'please stop',
  'pls stop',
  'stop stop',
  'stop all',
  'stopall',
  'stop texting',
  'stop texts',
  'stop texting me',
  'stop messaging me',
  'unsubscribe',
  'unsubscribe me',
  'opt out',
  'optout',
  'opt-out',
  'opt me out',
  'revoke',
  'remove',
  'remove me',
  'remove me please',
  'please remove me',
  'please remove',
  'take me off',
  'please take me off',
  'remove from list',
  'remove me from list',
  'do not text',
  "don't text",
  'dont text',
  'do not text me',
  "don't text me",
  'dont text me',
  'do not contact me',
  "don't contact me",
  'dont contact me',
  'leave me alone',
  'lose this number',
  'lose my number',
  'no more texts',
  'go away',
  'please go away',
  'cease',
  'please cease',
  'quit bugging me',
  'no further contact',
  'no further contact please',
];

/** Lower-case, straight apostrophes, single spaces. */
function normalizeForStop(messageBody) {
  return messageBody
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The message without anything around its words: "STOP!!", "\"stop\"",
 * "Stop 🛑" all become "stop". */
function bareMessage(normalized) {
  return normalized.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** The reasons the opt-out note has always used, so the office's searches
 * still find them. */

/** Spanish stop words, whole message (accents and punctuation ignored). The phone company only knows the
 * English ones, so for these the bot sends its own confirmation (47 CFR 64.1200(a)(10): any reasonable
 * words count). */
const SPANISH_OPT_OUT_KEYWORDS = [
  'alto',
  'para',
  'parar',
  'pare',
  'paren',
  'baja',
  'dar de baja',
  'cancelar',
  'cancela',
  'cancelen',
  'detener',
  'detengan',
  'basta',
  'ya basta',
  'salir',
  'quitar',
  'borrar',
  'no mas',
  'no mas mensajes',
  'no mas textos',
  'no me escriban',
  'no me escribas',
  'no me manden mensajes',
  'no me envien mensajes',
  'no me envien textos',
  'no me contacten',
  'dejame en paz',
  'dejenme en paz',
  'quitenme',
  'quitame',
];

/** Spanish stop requests inside a longer message: "por favor quítenme de la lista", "ya no me manden
 * mensajes", "dejen de enviar textos", "no quiero más mensajes", "no me llamen ni me escriban". */
const SPANISH_OPT_OUT_PHRASES = [
  /\b(?:quit(?:a|e|en)(?:me|nos)|elimin(?:a|e|en)(?:me|nos)|borr(?:a|e|en)(?:me|nos)|saqu(?:e|en|a)(?:me|nos))\b/,
  /\bde(?:j|jen|jes|ja)\s+de\s+(?:enviar|mandar|escribir|textear|molestar|contactar|llamar)/,
  /\bno\s+(?:me|nos)\s+(?:manden|envien|escriban|textee[ns]?|contacten|llamen|molesten|mande[ns]?|envie[ns]?)\b/,
  /\b(?:ya\s+)?no\s+(?:quiero|queremos)\s+(?:mas\s+)?(?:mensajes|textos|recibir|que\s+(?:me|nos)\s+(?:escriban|manden|envien|contacten))/,
  /\bdar(?:me|nos)?\s+de\s+baja\b/,
  /\b(?:quiero|queremos|favor\s+de|por\s+favor)\s+(?:parar|cancelar|detener)\s+(?:los\s+)?(?:mensajes|textos)\b/,
  /\bde(?:j|jen|jame|jenme)\s*(?:me|nos)?\s+en\s+paz\b/,
  /\bsaqu(?:e|en|a)(?:me|nos)?\s+de\s+(?:su|la|esta|esa)\s+lista\b/,
];

/** @param {string} t */
const stripAccents = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * True when the message is a Spanish request to stop.
 * @param {string} messageBody
 */
export function isSpanishStop(messageBody) {
  const text = stripAccents(normalizeForStop(messageBody)).replace(/¿|¡/g, '');
  const bare = bareMessage(text);
  if (!bare) return false;
  if (SPANISH_OPT_OUT_KEYWORDS.includes(bare)) return true;
  // "por favor", "gracias" around a keyword: "alto por favor", "pare gracias"
  const trimmed = bare.replace(/^(?:por favor|porfa|favor de)\s+/, '').replace(/\s+(?:por favor|porfa|gracias|ya)$/, '');
  if (SPANISH_OPT_OUT_KEYWORDS.includes(trimmed)) return true;
  return SPANISH_OPT_OUT_PHRASES.some((p) => p.test(text));
}

// ---------------------------------------------------------------------------
// The business's own texting system answering us
//
// Found 2026-12-11 (Gecko Service Pros): our "Is this Gecko Service Pros?" got
// the BUSINESS's automatic welcome, "[Gecko Service Pros Inc.]: You are now
// opted-in to receive SMS messages. For help, reply HELP. To opt-out, reply
// STOP. Message and data rates may apply." The bot read "To opt-out, reply
// STOP" as a stop request, sent "got it, you won't get any more texts" and
// blocked the lead, and a person there answered "Yes it is" a minute later.
// A sentence that TELLS US how to stop their texts ("reply STOP to opt out")
// is their fine print, not a request to stop ours. Only such instruction
// sentences are set aside: anything else in the same text is still read in
// full, so "STOP. Reply STOP to opt out" or a person's "stop texting me" with
// a footer under it is still a stop request.
// ---------------------------------------------------------------------------

const KEYWORD = String.raw`["'\u201C\u201D]?(?:stop|stopall|stop\s+all|end|cancel|unsubscribe|quit|opt[\s-]?out|help|info|start|unstop|yes|y)["'\u201C\u201D]?`;
/** "reply STOP", "text STOP", "respond with STOP", "send HELP", "STOP to opt out" */
const TELLS_A_KEYWORD = new RegExp(String.raw`\b(?:reply|text|txt|respond|send|msg|message)\s+(?:with\s+|back\s+)?(?:the\s+word\s+)?${KEYWORD}(?![\p{L}\p{N}])`, 'iu');
/** what the keyword is for: stopping their texts, help, opting in or back in */
const KEYWORD_PURPOSE =
  /\b(?:to|2|for)\s+(?:opt[\s-]?(?:out|in)|unsubscribe|cancel|stop|end|quit|help|info|more\s+info|assistance|support|be\s+removed|no\s+longer\s+receive|stop\s+receiving|resubscribe|opt\s+back\s+in)\b|\bopt[\s-]?out\b|\bunsubscribe\b|\bfor\s+help\b/i;
/** The rest of a carrier welcome: none of it says anything about our texts. */
const WELCOME_FINE_PRINT = [
  /\b(?:msg|message|messaging)\s*(?:&|and)\s*data\s+rates\s+(?:may|might|will)\s+apply\b/i,
  /\b(?:msg|message|messaging)\s+freq(?:uency)?\.?\s+(?:varies|may\s+vary|varies\s+by\s+\w+)\b/i,
  /\b(?:you\s+are|you'?re|you\s+have\s+been|you'?ve\s+been)\s+(?:now\s+)?(?:opted[\s-]?in|subscribed|signed\s+up|enrolled)\b/i,
  /\bthis\s+is\s+an\s+automated\s+(?:message|reply|response|text)\b/i,
  /\b(?:privacy\s+policy|terms\s+(?:of\s+service|&\s+conditions|and\s+conditions))\b/i,
];

/** The sentences of a text, split the way stopRequestReason splits them. Keeps "Inc." and "[Name]:" headers together.
 * @param {string} messageBody */
function sentencesOf(messageBody) {
  return String(messageBody || '')
    .split(/(?<=[.!?\n\r\u2026])\s+|[\n\r]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** A sentence of the other side's texting fine print ("To opt-out, reply STOP.", "Msg & data rates may apply."). */
// Never one where the writer speaks for themselves or asks ("How do I opt out, reply stop?",
// "I want to unsubscribe, reply STOP?"): that is a person, and their stop request counts.
const SPEAKS_FOR_SELF = /\b(?:i|i'm|im|i've|ive|i'd|me|my|myself)\b|\?\s*$/i;

/** @param {string} sentence */
function isSenderFinePrint(sentence) {
  if (SPEAKS_FOR_SELF.test(sentence.replace(/[\u2018\u2019]/g, "'"))) return false;
  if (TELLS_A_KEYWORD.test(sentence) && KEYWORD_PURPOSE.test(sentence)) return true;
  return WELCOME_FINE_PRINT.some((p) => p.test(sentence));
}

/**
 * The text with the sender's own opt-out instructions taken out ("For help, reply HELP. To opt-out,
 * reply STOP." and the like). Everything else is kept word for word.
 * @param {string} messageBody
 */
export function withoutSenderFinePrint(messageBody) {
  const all = sentencesOf(messageBody);
  const kept = all.filter((s) => !isSenderFinePrint(s));
  return kept.length === all.length ? String(messageBody || '') : kept.join(' ');
}

/** "[Gecko Service Pros Inc.]:", "Gecko Service Pros:" at the start of a texting system's message. */
const SENDER_HEADER = /^\s*(?:\[[^\]]{1,80}\]|[A-Z][\w&'.,\- ]{1,60}(?:Inc|LLC|Co|Corp|Ltd)\.?)\s*:?\s*/;

/**
 * True when the text is nothing but the business's own automatic message: a carrier welcome or
 * opt-in confirmation ("You are now opted-in ... reply STOP to opt out ... rates may apply"). No
 * person has answered yet, so it is neither a stop request nor an answer to our first text.
 * @param {string} messageBody
 */
export function isAutomatedWelcome(messageBody) {
  const all = sentencesOf(messageBody);
  if (!all.length) return false;
  const finePrint = all.filter(isSenderFinePrint);
  if (!finePrint.length) return false;
  // Every sentence is fine print, once a "[Business]:" header is taken off the first.
  return all.every((s, i) => isSenderFinePrint(i === 0 ? s.replace(SENDER_HEADER, '') : s) || bareMessage(normalizeForStop(i === 0 ? s.replace(SENDER_HEADER, '') : s)) === '');
}

/** Why this text is a request to stop texting, or null if it isn't one. The sender's own opt-out
 * instructions ("To opt-out, reply STOP.") are not a request to stop ours: see withoutSenderFinePrint.
 * @param {string} messageBody
 * @returns {string | null} */
export function stopRequestReason(messageBody) {
  const rest = withoutSenderFinePrint(messageBody);
  if (rest !== String(messageBody || '')) return rest.trim() ? stopRequestReason(rest) : null;
  const text = normalizeForStop(messageBody);
  const bare = bareMessage(text);
  if (!bare) return null;
  if (CARRIER_OPT_OUT_KEYWORDS.includes(bare) || OTHER_OPT_OUT_KEYWORDS.includes(bare)) return 'opt-out keyword';
  if (OPT_OUT_PHRASES.some((p) => p.test(text))) return 'opt-out phrase';
  if (isSpanishStop(messageBody)) return 'opt-out phrase';
  // Split before the spacing is normalized, so a new line still separates.
  for (const sentence of messageBody.split(/[.!?;\n\r\u2026]+/)) {
    const parts = sentence
      .split(/,|\s[-\u2013\u2014]+\s|[\u2013\u2014]/)
      .map((part) => bareMessage(normalizeForStop(part)))
      .filter(Boolean);
    if (parts.length > 0 && (STOP_SENTENCES.includes(parts[0]) || STOP_SENTENCES.includes(parts[parts.length - 1]))) return 'opt-out phrase';
  }
  const words = bare.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const question = /\?\s*$/.test(text) && !POLITE_REQUEST.test(bare);
  if (words.length <= SHORT_STOP_MAX_WORDS && !question && SHORT_STOP.test(text)) return 'opt-out phrase';
  // "We already have service STOP", "STOP I already have trash service":
  // "stop" as the last word, or a shouted STOP as the first.
  if (!question && LAST_WORD_STOP.test(text)) return 'opt-out phrase';
  if (FIRST_WORD_STOP.test(messageBody)) return 'opt-out phrase';
  return null;
}

/** A whole-message keyword the SMS company acts on by itself (blocking the
 * number and replying), so the bot sends no confirmation of its own. */
export function isCarrierOptOutKeyword(messageBody) {
  return CARRIER_OPT_OUT_KEYWORDS.includes(bareMessage(normalizeForStop(messageBody)));
}

/** "Text START to opt back in": words a lead uses to undo a stop. The bot
 * never undoes one itself; it flags the lead for a person. */
export function isResubscribeKeyword(messageBody) {
  return ['start', 'unstop', 'resume', 'subscribe', 'opt in', 'optin', 'opt-in'].includes(bareMessage(normalizeForStop(messageBody)));
}

/** "no need to follow up", "don't reach out again": not a request to stop
 * every text (they may still sign up), but the drip nudges must stop. */
// Only at the end of what they say about it: not "no need to follow up on
// that, just trash is fine" or "don't need to contact me about recycling".
const NO_FOLLOW_UP_END = String.raw`(?=\s*(?:[.!,;]|$|(?:with|to)\s+(?:me|us)\b|again\b|anymore\b|any\s+more\b))`;
const NO_FOLLOW_UP = new RegExp(
  String.raw`\b(?:no\s+need\s+(?:for\s+you\s+)?to|(?:please\s+)?(?:don'?t|dont|do\s+not)\s+(?:need\s+to\s+)?|no\s+more)\s*(?:(?:follow(?:ing)?[\s-]?(?:up|ups)|reach(?:ing)?\s+out|check(?:ing)?\s+(?:in|back))${NO_FOLLOW_UP_END}|contact(?:ing)?\s+(?:me|us)${NO_FOLLOW_UP_END}|text(?:ing)?\s+(?:me|us)\s+back\b)`,
);

/** Does this text ask the bot to stop following up? See NO_FOLLOW_UP. */
export function asksNoFollowUp(messageBody) {
  return NO_FOLLOW_UP.test(normalizeForStop(messageBody));
}

/** The lead's own texts that still count, oldest first: the ones after
 * their last START (or similar), which takes back any earlier request to
 * stop. */
function textsSinceResubscribe(history) {
  const leadTexts = history.filter((t) => t.direction === 'in');
  let lastResubscribe = -1;
  leadTexts.forEach((t, i) => {
    if (isResubscribeKeyword(t.body ?? '')) lastResubscribe = i;
  });
  return leadTexts.slice(lastResubscribe + 1);
}

/** The lead's latest request to stop that no later START (or similar) took
 * back, or null if there is none. Used by every job that reads back over a
 * conversation, so they all agree on who asked to stop. */
export function latestStopRequest(history) {
  for (const turn of textsSinceResubscribe(history).reverse()) {
    const reason = stopRequestReason(turn.body ?? '');
    if (reason) return { text: turn.body ?? '', reason, at: turn.created_at };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Replies a person must read
//
// Checked the moment a reply arrives, before the AI is ever asked. Broad on
// purpose: a false alarm means you read one text, a miss means the bot
// improvises on something it shouldn't. The first reason is the one shown.
// ---------------------------------------------------------------------------

/** A stop request with this reason gets no automatic confirmation text, only a person. */
export const CRISIS_REASON = 'possible crisis situation';
// The one fixed text sent when a reply reads like a crisis, before it is handed to a person.
// The same sentence is in leadfinder/botlab.py.
export const CRISIS_REPLY = "I'm an automated assistant and can't help with this, but people can. Call or text 988 any time, or 911 in an emergency.";

const ESCALATION_PATTERNS = [
  {
    pattern: new RegExp(
      [
        String.raw`\b(?:suicid\w*|self.?harm\w*|kill(?:ing)? myself|hurt(?:ing)? myself|harm(?:ing)? myself|end(?:ing)? my (?:own )?life|take my (?:own )?life|want(?:ed)? to die|wanna die|overdos\w*)\b`,
        String.raw`\b(?:hang(?:ing)?|shoot(?:ing)?|drown(?:ing)?)\s+myself\b|\bslit(?:ting)?\s+my\s+wrists?\b|\bjump(?:ing)?\s+off\s+(?:a|the)\s+(?:bridge|building|roof|cliff)\b`,
        String.raw`\b(?:don'?t|dont|do\s+not|doesn'?t|no\s+longer)\s+(?:want\s+to|wanna)\s+(?:live|be\s+alive|exist|be\s+here\s+any\s*more)\b`,
        String.raw`\b(?:wish|want)\s+(?:i\s+(?:was|were)|to\s+be)\s+dead\b|\bbetter\s+off\s+(?:dead|without\s+me)\b`,
        String.raw`\bend(?:ing)?\s+it\s+all\b(?!\s+(?:with|for)\b)|\bno\s+(?:reason|point)\s+(?:to|in)\s+(?:live|living|be\s+alive|go(?:ing)?\s+on)\b|\bdone\s+with\s+(?:life|living)\b|\brather\s+be\s+dead\b`,
        String.raw`\bcan'?t\s+go\s+on\s+(?:any\s*more|like\s+this|living)\b|\bcan'?t\s+go\s+on(?=\s*(?:[.!]|$))`,
        String.raw`\b(?:kms|unalive)\b|\b(?:take|swallow(?:ed)?|took)\s+all\s+(?:my|the|of\s+my|these)\s+(?:pills|meds|medication)\b`,
      ].join('|'),
      'i',
    ),
    reason: CRISIS_REASON,
  },
  {
    pattern:
      /\b(attorney|lawyer|lawsuit|sue|suing|bbb|better business bureau|regulator|complain\w*|cease\s*(?:(?:and|&|n)\s*|-and-)desist|tcpa|fcc|ftc|telephone consumer protection|federal (?:trade|communications) commission|legal action|harass\w*|(?:do[\s-]not[\s-]call|dnc)\s+(?:list|registry))\b/i,
    reason: 'legal or complaint wording',
  },
  { pattern: /\b(refunds?|charge ?back|money back|overcharg\w*|billing error|wrong charge|charged me|disput\w*)\b/i, reason: 'refund or billing dispute' },
  {
    pattern: /\b(real person|human|talk to (?:someone|somebody|a person)|speak to (?:someone|somebody|a person)|call me|give me a call|can you call|phone call)\b/i,
    reason: 'asked for a call or a person',
  },
  { pattern: /\b(talk|speak)\s+(to|with)\s+(a|the|your)?\s*(manager|supervisor|owner)\b/i, reason: 'asked for a call or a person' },
  { pattern: /\b(wrong number|wrong person|who is this|who('s| is) texting|do i know you|how did you get (?:this|my) (?:number|info))\b/i, reason: 'possible wrong number' },
  // A card number itself (hidden on arrival, see hideCardNumbers) or other details. Just asking "do you take cards?" is the bot's to answer.
  { pattern: /\[card number removed\]|\b(cvv|ssn|social security|routing number)\b/i, reason: 'payment or personal details sent by text' },
  {
    pattern: /\b(my order|i ordered|i (?:already )?paid|already paid|where(?:'s| is) my|haven'?t (?:got|gotten|received)|never (?:got|received))\b/i,
    reason: 'customer asking about an order',
  },
  { pattern: /\bcancel (my |the |this )?(order|account|subscription|purchase)\b/i, reason: 'asked to cancel an order' },
  { pattern: /\b(f+u+c+k\w*|shit\w*|asshole|bitch\w*|scam\w*|fraud\w*|spam\w*)\b/i, reason: 'angry wording' },
];

// A card number must never be kept. Every incoming text goes through this before it is saved, so the
// number never reaches the inbox, a note, an email or the AI. 13 to 19 digits that pass the card check sum.
export const CARD_REMOVED = '[card number removed]';
const CARD_RUN = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
const cardSum = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};
export const hideCardNumbers = (text) => String(text ?? '').replace(CARD_RUN, (run) => (cardSum(run.replace(/\D/g, '')) ? CARD_REMOVED : run));

const straight = (text) =>
  String(text ?? '')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”]/g, '"');

/** Every reason this reply needs a person, a possible crisis first. Empty when the bot may answer. */
export function escalationReasons(messageBody) {
  const text = straight(messageBody);
  const reasons = [];
  for (const { pattern, reason } of ESCALATION_PATTERNS) {
    if (pattern.test(text) && !reasons.includes(reason)) reasons.push(reason);
  }
  return reasons;
}

/** Why a stop request, or a text after one, still needs a person to read it. A wrong number needs nothing
 * more once texts stop, and neither do insults from someone who already said stop (Thomas, 2026-12-11:
 * Mogollon Chimney Sweeps texted "Stop" then "You guys are jackasses": clearly not interested, no person
 * needed). Legal words, a crisis, billing and order questions still go to a person.
 * @param {string} messageBody */
export const stopNeedsPersonReasons = (messageBody) => escalationReasons(messageBody).filter((reason) => reason !== 'possible wrong number' && reason !== 'angry wording');

/** A text after an opt-out that may want something from us: a question, or words of interest ("how much?",
 * "actually send me the info", "call me"). Anything else after a stop ("lol", "jackasses", "not interested")
 * needs no one: texts stay off and it is only noted.
 * @param {string} messageBody */
export const wantsSomethingAfterStop = (messageBody) =>
  /\?|\b(?:interested|price|prices|pricing|how much|cost|info|information|details|send|start|unstop|resume|yes|yeah|sure|ok|okay|call|text|email|flyers?|examples?|actually|changed my mind|sorry)\b/i.test(
    String(messageBody || '').replace(/\b(?:not|never|no|don'?t|dont|do not|stop)\s+(?:interested|send(?:ing)?|text(?:ing)?|call(?:ing)?|email(?:ing)?)\b/gi, ''),
  );

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const SITE = (process.env.TEXT_SITE || 'wrightaisolutions.org').toLowerCase().replace(/^www\./, '');

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const SCHEME_URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi;
// A bare host like "evil.example/pay". The ending has to start with a letter, so "$19.99" never matches.
const BARE_HOST_RE = /(?<![\w@.-])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62})(?![\w-])/gi;
const okHost = (host) => {
  const h = host
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  return h === SITE || h.endsWith(`.${SITE}`);
};

/** Links in a text that point anywhere other than our own site. Empty means none.
 *  `business`: the lead's name, which is a name and not a link even when it looks like one
 *  ("mint.carpetcleaning", "MoveAssist.pro": the audit, 2026-12-15, the intro to mint.carpetcleaning
 *  was refused and waited seven hours for a person).
 *  @param {string | null | undefined} text @param {string | null | undefined} [business] */
export function disallowedLinks(text, business = '') {
  const found = new Set();
  let clean = String(text ?? '')
    .normalize('NFKC')
    .replace(EMAIL_RE, ' ');
  const name = String(business || '')
    .normalize('NFKC')
    .trim();
  if (name.includes('.')) {
    for (const n of new Set([name, name.replace(/[\s,]+(?:llc|inc|co|corp|ltd)\.?$/i, '')])) {
      if (n.length > 2) clean = clean.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
    }
  }
  for (const m of clean.matchAll(SCHEME_URL_RE)) {
    const raw = m[0].replace(/[.,!?;:)\]]+$/, '');
    let url = null;
    try {
      url = new URL(raw);
    } catch {
      /* not a link we can read, so not allowed */
    }
    if (!url || !/^https?:$/.test(url.protocol) || !okHost(url.hostname)) found.add(raw);
  }
  for (const m of clean.replace(SCHEME_URL_RE, ' ').matchAll(BARE_HOST_RE)) {
    if (!okHost(m[1])) found.add(m[1]);
  }
  return [...found];
}

// ---------------------------------------------------------------------------
// Wording in a bot text that could come back on you
//
// Run on every text the bot sends, the moment it goes out. A match does not
// stop the bot: the text is already sent, so the lead gets the
// ai-liability-flag tag, a note and a star, and you get an email when email
// is set up. Biased toward few, real flags.
// ---------------------------------------------------------------------------

/** The service's real prices. The bot may write these dollar amounts and no others. */
// Full prices (the site) and the prices with the promo code, which is what leads are quoted. Both come
// from the one price list (prices.json, copied into lib/prices.js).
/** Our own promo said as a percent ("we're doing 40% off", Thomas 2026-12-11): exactly the promo's
 *  percent off, nothing else, in English or Spanish. The same in leadfinder/textbot.py. */
const OUR_PERCENT_OFF = new RegExp(`\\b${PRICE_LIST.promo.percent} ?(?:%|percent) (?:off|de descuento)\\b`, 'gi');
export const APPROVED_PRICES = PRICE_LIST.packages.flatMap((p) => [p.full, p.promo]);

const NEGATION_BEFORE = /\b(?:no|not|never|can'?t|cannot|won'?t|don'?t|doesn'?t|isn'?t|aren'?t|unable\s+to|without)\s+(?:\w+\s+){0,4}$/i;
const negatedBefore = (text, index) => NEGATION_BEFORE.test(text.slice(Math.max(0, index - 60), index));

const RULES = [
  {
    code: 'claims_to_be_human',
    why: 'says or implies the sender is a real person, not an AI',
    pattern:
      /\b(?:i'?m|i\s+am|this\s+is|you'?re\s+(?:talking|texting|chatting)\s+(?:to|with))\s+(?:a\s+|an\s+)?(?:real|actual|live)\s+(?:person|human|rep)\b|\b(?:i'?m|i\s+am)\s+(?:a\s+)?human\b|\b(?:i'?m|i\s+am|this\s+is)\s+not\s+(?:a\s+|an\s+)?(?:bot|robot|ai|chat\s?bot|computer|machine)\b/i,
  },
  {
    code: 'guarantee',
    why: 'makes a guarantee or an open-ended promise',
    unlessNegated: true,
    pattern: /\bguarantee[ds]?\b|\b(?:i|we)\s+promise\b|\b100\s?%\b|\b(?:for\s+life|forever)\b|\b(?:the\s+)?cheapest\b|\blowest\s+price\b/i,
  },
  {
    code: 'results_promise',
    why: 'promises results from the ad (more calls, customers or sales)',
    unlessNegated: true,
    pattern:
      /\b(?:will|you'?ll|gonna|going\s+to)\s+(?:get|see|bring|double|triple)\s+(?:you\s+)?(?:(?:a\s+lot\s+)?more|new|extra|your)\s+(?:calls|customers|clients|leads|business|sales|jobs)\b/i,
  },
  {
    code: 'discount_not_approved',
    why: "offers a discount or free work that isn't on the price list",
    unlessNegated: true,
    pattern:
      /\b(?:discount(?:ed|s)?|on\s+sale|sale\s+(?:price|ends|today|this\s+week)|(?:big|holiday|special)\s+sale|\d+\s?%\s+off|percent\s+off|half\s+(?:off|price)|waiv(?:e|ed|ing)|price\s+match|we'?ll\s+match|for\s+free|free\s+(?:flyer|ad|one|sample|trial)|on\s+the\s+house|no\s+charge|you(?:'ll|\s+will)?\s+save|saves?\s+you|save\s+\$?\d|reduced\s+(?:from|to|price)|marked?\s?down|markdown|on\s+special|special\s+(?:price|offer|deal)|knock(?:ed)?\s+(?:\$?\d+\s+)?off|\d+\s?%\s+(?:less|cheaper)|cheaper)\b/i,
  },
  { code: 'refund_promise', why: 'talks about a refund', unlessNegated: true, pattern: /\b(?:refund(?:s|ed|able)?|money\s+back)\b/i },
  {
    code: 'delivery_time_promise',
    why: "promises when the flyer will be ready, which isn't an approved fact",
    unlessNegated: true,
    pattern:
      /\b(?:within|in)\s+(?:\d+|an?|one|two|three|a\s+few)\s+(?:minutes?|hours?|days?)\b|\b(?:by|before)\s+(?:tomorrow|tonight|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\bsame[\s-]day\b/i,
  },
  {
    code: 'legal_statement',
    why: 'makes a legal statement or mentions legal action',
    pattern: /\blegally\b|\b(?:il)?legal\b|\blawsuit\b|\b(?:sue|suing)\b|\battorneys?\b|\blawyers?\b|\bliab(?:le|ility)\b|\byour\s+rights\b/i,
  },
  {
    code: 'admits_fault_or_offers_payment',
    why: 'admits fault or offers to pay for something',
    unlessNegated: true,
    pattern:
      /\b(?:our|my)\s+(?:fault|mistake|error)\b|\bwe\s+(?:messed|screwed)\s+up\b|\b(?:i|we)'?(?:ll|\s+will)\s+(?:pay|cover|reimburse|compensate)\b|\breimburs\w*\b|\bcompensat\w*\b/i,
  },
  {
    code: 'asks_for_payment_details',
    why: 'asks for card, bank or identity details by text',
    unlessNegated: true,
    pattern:
      /\b(?:card|credit\s+card|debit\s+card)\s+(?:number|info|information|details)\b|\bcvv\b|\bsecurity\s+code\b|\bsocial\s+security\b|\bssn\b|\b(?:routing|bank\s+account)\s+number\b|\b(?:send|text|give)\s+(?:me|us)\s+(?:your|ur)\s+(?:card|payment|bank)\b/i,
  },
  {
    code: 'pressure',
    why: 'uses pressure wording (deadline or scarcity)',
    pattern:
      /\blast\s+chance\b|\bact\s+now\b|\btoday\s+only\b|\b(?:offer|deal|price)\s+(?:expires|ends)\b|\blimited\s+time\b|\bonly\s+\d+\s+(?:spots?|left)\b|\bbefore\s+it'?s\s+too\s+late\b/i,
  },
  { code: 'insult_or_profanity', why: 'uses profanity or insults someone', pattern: /\b(?:fuck\w*|shit\w*|bitch\w*|asshole|bastard|idiot|moron|stupid|dumbass|crooks?|liars?)\b/i },
  {
    code: 'threat',
    why: 'threatens collections, credit reporting or other consequences',
    pattern: /\bcollections?\s+agenc\w+\b|\bsend\s+(?:you|this)\s+to\s+collections\b|\bcredit\s+(?:score|bureau|report)\b|\breport\s+you\b|\bor\s+else\b/i,
  },
];

// The same checks for texts written in Spanish (the bot answers in the lead's language). Run on the text
// with the accents taken off, so "garantía" and "garantia" are one word.
const SPANISH_NEGATION_BEFORE = /\b(?:no|nunca|jamas|tampoco|sin|ni)\s+(?:\w+\s+){0,4}$/i;
const SPANISH_RULES = [
  {
    code: 'guarantee',
    why: 'makes a guarantee or an open-ended promise',
    unlessNegated: true,
    pattern:
      /\bgarant(?:ia|izo|izamos|izado|izada|izan)\b|\bprometo\b|\bprometemos\b|\b100\s?%|\bde\s+por\s+vida\b|\bpara\s+siempre\b|\bmas\s+barat[oa]\b|\bprecio\s+mas\s+bajo\b/i,
  },
  {
    code: 'results_promise',
    why: 'promises results from the ad (more calls, customers or sales)',
    unlessNegated: true,
    pattern: /\b(?:tendra[sn]?|conseguira[sn]?|recibira[sn]?|vera[sn]?)\s+(?:mas|muchos\s+mas|nuevos|nuevas)\s+(?:llamadas|clientes|ventas|trabajos|negocio)\b/i,
  },
  {
    code: 'discount_not_approved',
    why: "offers a discount or free work that isn't on the price list",
    unlessNegated: true,
    pattern:
      /\b(?:descuentos?|rebajas?|gratis|\d+\s?%\s+(?:de\s+)?(?:descuento|menos)|mitad\s+de\s+precio|sin\s+costo|sin\s+cargo|ahorra(?:ra|s)?|oferta\s+especial|precio\s+especial|de\s+regalo)\b/i,
  },
  { code: 'refund_promise', why: 'talks about a refund', unlessNegated: true, pattern: /\b(?:reembolsos?|devolucion\s+del\s+dinero|le\s+devolvemos\s+(?:su|el)\s+dinero)\b/i },
  {
    code: 'delivery_time_promise',
    why: "promises when the flyer will be ready, which isn't an approved fact",
    unlessNegated: true,
    pattern: /\b(?:en|dentro\s+de)\s+(?:\d+|una?|dos|tres|unos\s+pocos)\s+(?:minutos?|horas?|dias?)\b|\bpara\s+(?:manana|esta\s+noche|hoy)\b|\bel\s+mismo\s+dia\b/i,
  },
  {
    code: 'pressure',
    why: 'uses pressure wording (deadline or scarcity)',
    pattern: /\bultima\s+oportunidad\b|\bsolo\s+hoy\b|\btiempo\s+limitado\b|\bsolo\s+quedan\s+\d+\b|\bantes\s+de\s+que\s+sea\s+tarde\b/i,
  },
  {
    code: 'asks_for_payment_details',
    why: 'asks for card, bank or identity details by text',
    unlessNegated: true,
    pattern: /\bnumero\s+de\s+(?:la\s+)?tarjeta\b|\bdatos\s+de\s+(?:la\s+)?tarjeta\b|\bcvv\b|\bcodigo\s+de\s+seguridad\b|\bseguro\s+social\b|\bnumero\s+de\s+(?:cuenta|ruta)\b/i,
  },
  { code: 'insult_or_profanity', why: 'uses profanity or insults someone', pattern: /\b(?:mierda|pendej[oa]s?|idiota|estupid[oa]|ladron(?:es)?|mentiros[oa]s?|cabron(?:es)?)\b/i },
];

const DOLLAR = /\$\s?(\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?)/g;
const BARE_NUMBER = /\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?/g;
const amounts = (text, pattern) => [...String(text).matchAll(pattern)].map((m) => Number((m[1] ?? m[0]).replace(/,/g, ''))).filter((n) => !Number.isNaN(n));

// Deal words are fine when the bot talks about the deal on THEIR flyer while taking an order: a deal
// they stated (not one they asked us for) repeated back, or asking what discount they offer.
const THEIR_DEAL = /\b(?:discounts?|deals?) (?:that )?you (?:offer|run|give|have|want)\b|\byour (?:own )?(?:discount|deal)/i;
const aboutTheirDeal = (text, match, leadTexts) => {
  const at = match.index ?? 0;
  if (THEIR_DEAL.test(text.slice(Math.max(0, at - 12), at + match[0].length + 30))) return true;
  const stated = leadTexts
    .filter((t) => t && !String(t).includes('?'))
    .join(' ')
    .toLowerCase();
  return stated.includes(match[0].trim().toLowerCase());
};

/**
 * Every flag for one text the bot sent. Empty when the text is fine. At most one flag per rule.
 * `leadTexts` are the lead's own texts: a dollar amount they brought up first may be repeated back.
 */
export function liabilityFlags(rawText, { leadTexts = [], business = '' } = {}) {
  const text = straight(rawText).replace(OUR_PERCENT_OFF, 'our promo');
  if (!text.trim()) return [];
  const flags = [];
  for (const rule of RULES) {
    const pattern = new RegExp(rule.pattern.source, `${rule.pattern.flags}g`);
    for (const match of text.matchAll(pattern)) {
      if (rule.unlessNegated && negatedBefore(text, match.index ?? 0)) continue;
      if (rule.code === 'discount_not_approved' && aboutTheirDeal(text, match, leadTexts)) continue;
      flags.push({ code: rule.code, why: rule.why, quote: match[0].trim() });
      break;
    }
  }
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const rule of SPANISH_RULES) {
    if (flags.some((f) => f.code === rule.code)) continue;
    const pattern = new RegExp(rule.pattern.source, `${rule.pattern.flags}g`);
    for (const match of plain.matchAll(pattern)) {
      if (rule.unlessNegated && SPANISH_NEGATION_BEFORE.test(plain.slice(Math.max(0, (match.index ?? 0) - 60), match.index ?? 0))) continue;
      if (
        rule.code === 'discount_not_approved' &&
        aboutTheirDeal(
          plain,
          match,
          leadTexts.map((t) =>
            String(t)
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, ''),
          ),
        )
      )
        continue;
      flags.push({ code: rule.code, why: rule.why, quote: match[0].trim() });
      break;
    }
  }
  const fromLead = new Set(leadTexts.flatMap((t) => amounts(t, BARE_NUMBER)));
  const bad = [...new Set(amounts(text, DOLLAR).filter((n) => !APPROVED_PRICES.includes(n) && !fromLead.has(n)))];
  if (bad.length) flags.push({ code: 'price_not_approved', why: "quotes a dollar amount that isn't on the price list", quote: bad.map((n) => `$${n}`).join(', ') });
  // Their own website, which the bot asks for to put on the flyer, may be repeated back to them.
  const host = (l) =>
    l
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0];
  const theirs = new Set(leadTexts.flatMap((t) => disallowedLinks(t).map(host)));
  const links = disallowedLinks(text, business).filter((l) => !theirs.has(host(l)));
  if (links.length) flags.push({ code: 'link_not_ours', why: "contains a link that isn't your own site", quote: links[0] });
  return flags;
}

export const describeFlags = (flags) => flags.map((f) => `${f.why} ("${f.quote}")`).join('; ');

/** A text after the bot closed a "no thanks" conversation that opens it again: a question, or interest
 * ("actually, how much?", "send me the examples"). A thank-you or goodbye does not (Shade Tree
 * Landscapes, 2026-12-11: "Thanks so much, Thomas! Take care" needed no one).
 * @param {string} messageBody */
export const reopensAfterClose = (messageBody) =>
  /\?|\b(?:interested|price|prices|pricing|how much|cost|info|information|details|send|examples?|flyers?|actually|changed my mind|reconsider|maybe|call me|order|buy)\b/i.test(
    String(messageBody || '').replace(/\b(?:not|never|no|don'?t|dont|do not)\s+(?:interested|send(?:ing)?|need\w*|want\w*)\b/gi, ''),
  );
