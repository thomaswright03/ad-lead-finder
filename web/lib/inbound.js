import { botMode, deliver, startBotRun } from './bot';
import {
  afterConfirm,
  afterHello,
  afterYes,
  askAgain,
  asksWhoThisIs,
  confirmsItIsThem,
  withName,
  consentFor,
  examplePictures,
  introMessage,
  isConfirmAsk,
  isHello,
  isSpanish,
  recordYes,
  saysNo,
  saysYes,
} from './consent';
import {
  AD2_CAMPAIGN,
  AD6_CAMPAIGN,
  voiceMessage,
  voiceWords,
  isSamplesCampaign,
  AD3_NOT_A_CUSTOMER,
  AD3_NOT_A_CUSTOMER_ES,
  asksWhatWeWant,
  AD2_EXAMPLE,
  AD2_OFFER_TEXT,
  AD2_OFFER_TEXT_ES,
  AD_CAMPAIGN,
  AD_OFFER_TEXT,
  AD_OFFER_TEXT_ES,
  AD_PICTURE_PATH,
  CONFUSED,
  confusedAgain,
  introPictures,
  isAdAsk,
  explicitInterest,
  isSpanishAsk,
  whoWeAre,
} from './consentWords.js';
import { adPictureToken, adPictureUrl } from './adPicture';
import { introTemplate } from './knowThem';
import { sql, today } from './db';
import { mailOwner } from './mail';
import { recordOptOut } from './optout';
import {
  asksNoFollowUp,
  CRISIS_REASON,
  CRISIS_REPLY,
  escalationReasons,
  isAutomatedWelcome,
  isCarrierOptOutKeyword,
  isResubscribeKeyword,
  isSpanishStop,
  stopNeedsPersonReasons,
  wantsSomethingAfterStop,
  reopensAfterClose,
  stopRequestReason,
  withoutSenderFinePrint,
} from './safety';
import { addNote, addTag, CARED_TAG, funnel, NOT_INTERESTED_TAG, PAUSED_TAG, removeTag, tagsOf, TEXT_DRIP_ROUND } from './tags';
import { unmarkNotInterested } from './notInterested';
import { twilioOn } from './twilio';
import { logged } from './log.js';
import { askSamples } from './samples';
import { buyingSign, BUYING_TAG } from './buyingSign.js';

// What happens the moment a reply arrives, before any AI. Same order as the Kaizen bot's reply
// handler: do-not-contact, not the bot's lead, already opted out, a stop request, a person
// already has it, bot switched off, a reply a person must read, and only then the bot.

// Thomas's wording, 2026-12-11 4:10 PM.
export const STOP_CONFIRMATION = "got it, you won't get any more texts from me. have a great day.";

/** The same confirmation for a Spanish stop request (ALTO, PARAR, BAJA, ...). */
export const STOP_CONFIRMATION_ES = 'Entendido, no recibirá más mensajes míos. Que tenga un buen día.';

const markRead = (textId) => sql`update texts set seen = true where id = ${textId}`;
const quote = (body) => `"${String(body).slice(0, 500)}"`;

/** A request to stop, from a lead the bot works. Returns { confirmed, flaggedForPerson }. */
async function handleStopRequest(lead, tags, body, textId, reason, { mode, source = 'reply', send }) {
  const personHasThread = tags.includes('ai-needs-human');
  const alsoNeeds = stopNeedsPersonReasons(body);
  const ordered = tags.includes('ai-order-placed');
  const flagged = alsoNeeds.length > 0 || ordered;
  await recordOptOut(lead.id, { reason, said: body, source, needsHuman: flagged ? `stop request that also needs you: ${alsoNeeds[0] || 'they have an order'}` : null });
  // One fixed confirmation for a stop request in everyday words. None when the phone company
  // already answers (STOP and the other keywords), while a person has the conversation, while the
  // bot is off, or for a possible crisis.
  let confirmed = false;
  if (mode !== 'off' && twilioOn() && !personHasThread && !isCarrierOptOutKeyword(body) && !alsoNeeds.includes(CRISIS_REASON)) {
    const res = await deliver(lead.id, isSpanish(body) || isSpanishStop(body) ? STOP_CONFIRMATION_ES : STOP_CONFIRMATION, { by: 'Bot', confirmStop: true, ...(send && { send }) });
    confirmed = Boolean(res.ok);
  }
  if (flagged) {
    await addNote(
      lead.id,
      `AI asked a person to read a stop request: ${quote(body)}. Texts to them are now stopped.` +
        (alsoNeeds.length ? ` The same text was also flagged for: ${alsoNeeds.join('; ')}, so please read it and follow up another way if it needs an answer.` : '') +
        (ordered ? ' They have an order from the website and may want to cancel it: please call them.' : ''),
    );
  } else if (!personHasThread && mode !== 'off') {
    await markRead(textId); // no reply is coming, so it shouldn't sit unread
  }
  return { confirmed, flaggedForPerson: flagged };
}

/** A text from a lead who already opted out. They get no AI reply, whatever they text next. */
async function handleOptedOutText(lead, tags, body, textId, stopReason, mode) {
  const alsoNeeds = stopNeedsPersonReasons(body);
  const alsoLine = alsoNeeds.length ? ` The same text was also flagged for: ${alsoNeeds.join('; ')}, so please read it.` : '';
  if (stopReason) {
    if (alsoNeeds.length) await addTag(lead.id, 'ai-needs-human', { why: `stop request that also needs you: ${alsoNeeds[0]}` });
    await addNote(lead.id, `Lead texted another stop request after opting out: ${quote(body)}. Nothing was sent.${alsoLine}`);
    if (!alsoNeeds.length && !tags.includes('ai-needs-human') && mode !== 'off') await markRead(textId);
    return;
  }
  // Nothing to answer (an insult, "lol", "not interested"): texts stay off, the text is noted, no person.
  if (!alsoNeeds.length && !isResubscribeKeyword(body) && !wantsSomethingAfterStop(body)) {
    await addNote(lead.id, `Lead texted after opting out: ${quote(body)}. It asks for nothing, so nothing was sent and no one needs to read it. Texts stay off.`);
    await markRead(textId);
    return;
  }
  await addTag(lead.id, 'ai-needs-human', { why: 'texted after opting out' });
  await addNote(
    lead.id,
    (isResubscribeKeyword(body)
      ? `Lead texted ${quote(body)} after opting out. The AI won't reply or undo the opt-out itself: if they want texts again, remove the ai-opted-out and ai-needs-human tags.`
      : `Lead texted after opting out: ${quote(body)}. The AI won't reply to someone who asked to stop texts; a person should read it and decide whether to answer.`) + alsoLine,
  );
}

/**
 * Handles one reply that was just saved. `lead` is the matching lead or undefined.
 * Returns a short word for what was done (used by the tests and the log).
 */
/** `from` is set when they answered from another number than the lead's `phone` (lib/otherNumber.js).
 * @param {{ lead: any, phone: string, body: string, textId: any, send?: any, from?: string }} args */
export async function handleInbound({ lead, phone, body, textId, send, from = '' }) {
  const stopReason = stopRequestReason(body);
  // A number that texts us can get texts after all (lib/textFail.js marked it after a failed text).
  // A text from another number says nothing about the lead's own number.
  await sql`delete from text_bad_numbers where phone = ${from || phone}`;
  if (!lead) {
    // Not one of your leads: a stop request is still honoured, and START takes it back.
    if (stopReason) await sql`insert into text_optouts (phone) values (${phone}) on conflict do nothing`;
    else if (isResubscribeKeyword(body)) await sql`delete from text_optouts where phone = ${phone}`;
    return stopReason ? 'opted_out_unknown_number' : 'unknown_number';
  }
  // The business's own texting system answered (Gecko Service Pros, 2026-12-11: "You are now
  // opted-in ... To opt-out, reply STOP ..."). Not a stop request, not an answer to text 1 and not
  // a reply to the bot: nothing is sent and nothing changes until a person there writes back.
  if (isAutomatedWelcome(body)) {
    await addNote(
      lead.id,
      `Their texting system sent an automatic message: ${quote(body)}. It is not a stop request and not an answer, so nothing was sent. The bot waits for a person to write back.`,
    );
    return 'automated_welcome';
  }
  // Their own fine print under a real answer ("Yes it is. Reply STOP to opt out.") is left out of the checks below.
  const said = withoutSenderFinePrint(body);
  await funnel(lead.id, 'responded');
  // Any text from them starts the drip over: 2 new nudges if they go quiet again (Thomas, 2026-12-10).
  /** @type {string[]} */
  const had = await tagsOf(lead.id);
  for (const t of had.filter((/** @type {string} */ x) => TEXT_DRIP_ROUND.includes(x))) await removeTag(lead.id, t);
  // A lead marked Taken care of that texts again goes back into Needs you (Thomas, 2026-12-12).
  if (had.includes(CARED_TAG)) {
    await removeTag(lead.id, CARED_TAG);
    await addNote(lead.id, 'They texted again, so this lead is back in Needs you.');
  }
  // Marked Not interested by hand (lib/notInterested.js), but now they ask the price or pick a flyer
  // (lib/buyingSign.js): the mark comes off, wherever the text goes next.
  const changedMind = had.includes(NOT_INTERESTED_TAG) && !stopReason ? buyingSign(said) : '';
  if (changedMind) await unmarkNotInterested(lead.id, 'Bot', { why: `Not interested taken off: they ${changedMind} (${quote(body)}).` });
  const tags = had.filter((/** @type {string} */ x) => !TEXT_DRIP_ROUND.includes(x) && x !== CARED_TAG && !(changedMind && x === NOT_INTERESTED_TAG));
  const mode = await botMode().catch(logged('inbound: botMode()', 'off'));
  const usual = async () => {
    await sql`insert into activities (lead_id, outcome, notes) values (${lead.id}, 'text_reply', ${body.slice(0, 200) || '(a picture)'})`;
    // A reply puts the lead back at the top of today's queue.
    await sql`update leads set next_follow_up = ${today()}, updated_at = now() where id = ${lead.id} and status <> 'do_not_call'`;
    // No email for a reply: replies show in the inbox and on the Bot page. You are emailed when
    // someone agrees to buy (lib/bot.js, the text with the pay link) and when they pay (the site).
  };

  // Marked Do not contact (by a call outcome, say): nothing is ever sent, but a stop request is still written down.
  if (lead.status === 'do_not_call' && !tags.includes('ai-opted-out')) {
    if (stopReason) await recordOptOut(lead.id, { reason: stopReason, said: body, source: 'reply while marked Do not contact' });
    return 'skipped_do_not_contact';
  }
  if (tags.includes('ai-opted-out')) {
    await handleOptedOutText(lead, tags, body, textId, stopReason, mode);
    return 'skipped_opted_out';
  }
  // The bot closed a "no thanks" conversation (tag ai-closed). A thank-you or goodbye gets no reply and
  // needs no one; a question or interest opens it again and the rules below go on as usual.
  if (tags.includes('ai-closed') && !stopReason) {
    if (!reopensAfterClose(said) && !stopNeedsPersonReasons(said).length) {
      await usual();
      await sql`update leads set next_follow_up = null where id = ${lead.id}`;
      await addNote(lead.id, `They texted ${quote(body)} after the bot closed the conversation. Nothing to answer, so nothing was sent.`);
      await markRead(textId);
      return 'closed_goodbye';
    }
    await removeTag(lead.id, 'ai-closed');
    tags.splice(tags.indexOf('ai-closed'), 1);
    await addNote(lead.id, `They texted ${quote(body)} after the bot closed the conversation, so it is open again.`);
  }
  const eligible = tags.includes('ai-outreach-eligible');
  // They texted us first (we never texted this number): the bot sends them nothing, not even the stop
  // confirmation (Thomas, 2026-12-14). A stop request is still recorded. A reply from another phone
  // (`from`) only reaches here when it names a business we texted, so that one is never "first".
  const wroteFirst = !from && !(await weTextedThem(phone));
  // Checked before the ai-needs-human lockout, so a stop request is recorded even while a person has the thread.
  if (stopReason) {
    await handleStopRequest(lead, tags, body, textId, stopReason, {
      mode: eligible && !wroteFirst ? mode : 'off',
      send,
      source: tags.includes('ai-needs-human') ? 'reply after a person took over' : mode === 'off' ? 'reply while the bot was off' : 'reply',
    });
    return 'opted_out';
  }
  await usual();
  // A text that reads like a crisis: one fixed text with 988 and 911 goes out right away, whatever
  // the bot's setting, and the conversation is handed to a person. At most once a day per number.
  // Never to a number that asked to stop (those returned above).
  if (escalationReasons(body)[0] === CRISIS_REASON) {
    let sent = false;
    let earlier = false;
    if (twilioOn()) {
      const [already] = await sql`select 1 from texts where phone = ${phone} and direction = 'out' and body = ${CRISIS_REPLY} and created_at > now() - interval '1 day' limit 1`;
      earlier = Boolean(already);
      if (!already) sent = Boolean((await deliver(lead.id, CRISIS_REPLY, { by: 'Bot', safety: true, ...(send && { send }) })).ok);
    }
    await addTag(lead.id, 'ai-needs-human', { why: CRISIS_REASON });
    await addNote(
      lead.id,
      `AI escalated to human: ${CRISIS_REASON}. Lead said: ${quote(body)}. ${sent ? 'The fixed text with 988 and 911 was sent.' : earlier ? 'They already got the fixed text with 988 and 911 in the last day, so it was not sent again.' : 'The fixed text with 988 and 911 was NOT sent.'} Please read this one now.`,
    );
    await mailOwner({
      kind: 'crisis',
      subject: `READ NOW: ${lead.business} sent a text that reads like a crisis`,
      text: `${body}\n\n${sent ? 'They were sent the fixed text with 988 and 911.' : earlier ? 'They already got the fixed text with 988 and 911 in the last day.' : 'No text was sent to them.'}`,
    });
    return 'escalated_crisis';
  }
  // Their answer to the first text. They agreed to texts on the call, text 1 asked "is this ...?",
  // and any answer except "no" or "wrong number" opens the conversation: it is stored with the
  // question, and one fixed text follows with who we are, the examples and the promo code.
  // (The older "reply YES" request still needs a YES.) Until then the bot writes nothing here.
  const consent = await consentFor(phone);
  // Their first answer could not be read and went to a person; now they plainly say it is them (the
  // audit, 2026-12-15: Thai Combination Massage wrote an address, then "Yes" two hours later, and
  // waited eight hours for someone to give the lead back). The bot takes it from here.
  if (
    consent &&
    !consent.yes_at &&
    consent.intro &&
    consent.reading === 'done:other' &&
    tags.includes('ai-needs-human') &&
    !tags.includes(PAUSED_TAG) &&
    confirmsItIsThem(said) &&
    mode !== 'off'
  ) {
    await removeTag(lead.id, 'ai-needs-human');
    tags.splice(tags.indexOf('ai-needs-human'), 1);
    await addNote(lead.id, `Their first answer needed a person, and now they answered ${quote(body)}: a plain yes, so the bot carries on by itself.`);
  }
  if (consent && !consent.yes_at) {
    // The owner's "I know them" first question (lib/knowThem.js): their answer gets his intro.
    const intro = Boolean(consent.intro);
    const first = intro || isHello(consent.wording);
    // Text 1 since 2026-12-24 asks them to reply YES (lib/consentWords.js confirmAsk): only a YES opens
    // texting (below), and a no or anything a person must read goes to a person, as with the older text 1.
    const confirm = isConfirmAsk(consent.wording);
    const reasons = first || confirm ? escalationReasons(said) : [];
    const notThem = (first || confirm) && (saysNo(said) || /\b(wrong number|wrong person)\b/i.test(said));
    const forPerson = reasons.filter((r) => r !== 'possible wrong number');
    // "I know them" (Thomas, 2026-12-11): the bot's AI reads the answer first (a bot run picks a label,
    // applyReadings below acts on it). A reply a person must read still goes straight to them. A plain
    // "Yes it is" needs no reading: the intro goes out now, not after a bot run (Niki waited 6 minutes).
    if (intro && !confirmsItIsThem(said) && !forPerson.length && mode !== 'off' && !tags.includes('ai-needs-human') && !(await oldIntroSent(phone))) {
      await sql`update text_consents set reading = 'pending', reading_text_id = ${textId} where phone = ${phone} and yes_at is null`;
      await startBotRun({ phone }).catch(logged('inbound: startBotRun()', false));
      return 'reading_answer';
    }
    if (notThem || forPerson.length) {
      const why = notThem ? 'answered the first text with a no or wrong number' : forPerson[0];
      await addTag(lead.id, 'ai-needs-human', { why });
      await addNote(lead.id, `They answered the first text with ${quote(body)} (${why}). Nothing more was sent. Please read it.`);
      return notThem ? 'first_text_not_them' : 'escalated';
    }
    if (tags.includes(NOT_THEIR_AD_TAG) && !explicitInterest(said) && !confirmsItIsThem(said)) {
      await addNote(lead.id, `They said the ad is not theirs, and then wrote ${quote(body)}. That is not a yes, so nothing was sent and no sample flyers were asked for.`);
      return 'not_their_ad_quiet';
    }
    const opened = (first || saysYes(said)) && (await recordYes(phone, { body, textId }));
    return openFirst({ lead, phone, consent, body, textId, tags, mode, send, opened, intro, first, eligible });
  }
  if (wroteFirst) {
    const [{ n }] = await sql`select count(*)::int as n from texts where phone = ${phone} and direction = 'in'`;
    if (n <= 1)
      await addNote(lead.id, `They texted us first: ${quote(body)}. We never texted this number, so the bot did not answer. Answer it yourself from Texts if you want to.`);
    return 'wrote_first';
  }
  return afterFirst({ lead, phone, body, textId, tags, mode, eligible, consent });
}

/** True once we sent this number a text, or asked it the first question ("Is this ...?", "I know them"). @param {string} phone */
const weTextedThem = async (phone) =>
  (
    await sql`select 1 from texts where phone = ${phone} and direction = 'out'
             union all select 1 from text_consents where phone = ${phone} limit 1`
  ).length > 0;

/** An "I know them" text 1 sent before 10:45 AM on 2026-12-11 was the intro itself, videos included. @param {string} phone */
// (Text 1 of the Facebook ad campaign carries a picture too, of their own ad: that one is not an intro.)
const oldIntroSent = async (phone) =>
  (await sql`select 1 from texts where phone = ${phone} and direction = 'out' and pictures is not null and pictures::text !~ ${AD_PICTURE_PATH} limit 1`).length > 0;

/**
 * Their answer opened texting (or did not): the note, then text 2 (the examples, or for "I know them"
 * the owner's intro with the videos). An old intro's answer goes on to the bot like any later text.
 * @param {any} a
 */
async function openFirst({ lead, phone, consent, body, textId, tags, mode, send, opened, intro, first, eligible }) {
  {
    if (opened) {
      await addTag(lead.id, 'ai-outreach-eligible');
      await addNote(
        lead.id,
        first
          ? `Texting is open for this number: they answered ${quote(body)} to the first text "${consent.wording}"`
          : `Written permission to text is on file: they replied ${quote(body)} to "${consent.wording}"`,
      );
      if (tags.includes('ai-needs-human') || mode === 'off') return 'consent_recorded';
    }
    // An "I know them" text 1 sent before 10:45 AM on 2026-12-11 was the intro itself, videos
    // included: its answer goes to the bot like any later text (below).
    const oldIntro = opened && intro && (await oldIntroSent(phone));
    if (oldIntro) consent.yes_at = new Date();
    else if (opened) {
      // Text 2 carries the example flyers as pictures and is signed with a first name: whoever
      // sent text 1, or whose lead it is when the bot sent it.
      const confirm = isConfirmAsk(consent.wording);
      const [own] = first || confirm ? await sql`select owner, campaign from leads where id = ${lead.id}`.catch(logged('inbound: database read', [])) : [];
      // Answer in the language they used (or the first text was in).
      const spanish = isSpanish(body) || /^Hola, ¿es usted /.test(String(consent.wording || '')) || isSpanishAsk(consent.wording);
      // "I know them": text 2 is the owner's warm-up question (Settings > Text scripts), with no videos:
      // the bot chats about their business first and sends the videos with its pitch (Thomas, 2026-12-12).
      // The Facebook ad campaign (Thomas, 2026-12-12): they said the ad is theirs, so text 2 is the offer
      // to send a few examples, with no videos; the bot sends them on their yes.
      // Facebook Campaign 2.0 (Thomas, 2026-12-14): text 2 is his wording with ONE example video, the
      // Poster, and asks if this number goes on their flyer; the bot then takes the order.
      const two = intro && own?.campaign === AD2_CAMPAIGN;
      // Facebook Campaign 3.0 (Thomas, 2026-12-14): their yes gets no text back (Thomas, 7:13 PM: no "Give me a
      // few minutes" text). Their three sample flyers are asked for (lib/samples.js), and the sample run sends
      // them, with the question, as text 2 about ten minutes later.
      if (intro && isSamplesCampaign(own?.campaign)) {
        await askSamples(lead.id);
        await addNote(
          lead.id,
          `Facebook Campaign ${own?.campaign === 'fbad5' ? '5.0' : '3.0'}: their three sample flyers are being made. They go out by text in about ten minutes.`,
        );
        // "who is this?" is a question: it gets who we are now, and the three follow as usual (Faithful Hands, 2026-12-15).
        // A question about what we want ("How can I help you?", "Do you need service?") gets one plain line now
        // (the 12-15 bot review: 3 of 5 stops came right after the samples, from businesses that asked it).
        if (asksWhoThisIs(body) || asksWhatWeWant(body)) {
          const who = asksWhoThisIs(body) ? whoWeAre(consent.asked_by, own?.owner, { spanish }) : spanish ? AD3_NOT_A_CUSTOMER_ES : AD3_NOT_A_CUSTOMER;
          if (mode === 'on') await deliver(lead.id, who, { by: 'Bot', ...(send && { send }) });
          else await sql`insert into bot_drafts (lead_id, kind, body, status, reply_to) values (${lead.id}, 'reply', ${who}, 'draft', ${textId})`;
        }
        return 'consent_recorded';
      }
      // Facebook Campaign 6.0 (Thomas, 2026-12-31): their yes gets his recorded voice message at once, then the bot
      // goes on in words only. A question they asked with it is answered in front.
      if (intro && own?.campaign === AD6_CAMPAIGN) {
        const line = asksWhoThisIs(body) ? whoWeAre(consent.asked_by, own?.owner, { spanish }) : asksWhatWeWant(body) ? (spanish ? 'No soy cliente.' : 'Not a customer.') : '';
        const words = voiceWords({ spanish, line });
        if (mode === 'on') {
          const res = await deliver(lead.id, words, { by: 'Bot', pictures: spanish ? [] : [voiceMessage()], ...(send && { send }) });
          if ('ok' in res && res.ok) await addTag(lead.id, 'ai-outreach-sent');
        } else {
          await sql`insert into bot_drafts (lead_id, kind, body, status, reply_to, after)
                    values (${lead.id}, 'reply', ${words}, 'draft', ${textId}, ${spanish ? null : sql.json({ voice: true })})`;
        }
        return 'consent_recorded';
      }
      const adOffer = two ? (spanish ? AD2_OFFER_TEXT_ES : AD2_OFFER_TEXT) : spanish ? AD_OFFER_TEXT_ES : AD_OFFER_TEXT;
      const example = two ? introPictures().filter((u) => u.endsWith(`/${AD2_EXAMPLE}`)) : [];
      const next =
        intro && (own?.campaign === AD_CAMPAIGN || two)
          ? asksWhoThisIs(body)
            ? withName(adOffer, consent.asked_by, own?.owner, { spanish })
            : adOffer
          : intro
            ? asksWhoThisIs(body)
              ? withName(introMessage((await introTemplate()).text, lead.business, { spanish }), consent.asked_by, own?.owner, { spanish })
              : introMessage((await introTemplate()).text, lead.business, { spanish })
            : first
              ? afterHello(consent.asked_by, own?.owner, { spanish })
              : confirm
                ? afterConfirm(consent.asked_by, own?.owner, { spanish })
                : afterYes({ spanish });
      if (mode === 'on') {
        const res = await deliver(lead.id, next, { by: 'Bot', pictures: two ? example : (first && !intro) || confirm ? examplePictures() : [], ...(send && { send }) });
        if (res.ok) await addTag(lead.id, 'ai-outreach-sent');
      } else {
        await sql`insert into bot_drafts (lead_id, kind, body, status, reply_to, after)
                  values (${lead.id}, 'reply', ${next}, 'draft', ${textId}, ${two ? sql.json({ example: AD2_EXAMPLE }) : (first && !intro) || confirm ? sql.json({ pictures: true }) : null})`;
      }
      return 'consent_recorded';
    }
  }
  return afterFirst({ lead, phone, body, textId, tags, mode, eligible, consent });
}

/** Every later text, once the first text is answered: nudge rules, escalations, then the bot. @param {any} a */
async function afterFirst({ lead, body, tags, mode, eligible, consent }) {
  // A buying sign puts them at the top of Call now (lib/buyingSign.js), whoever has the conversation:
  // Eternal Beauty Aesthetic's "¿Cuánto cobras?" (2026-12-15) came while a person had her and sat 7 hours.
  const sign = buyingSign(body);
  if (sign && !tags.includes(BUYING_TAG)) {
    await addTag(lead.id, BUYING_TAG);
    await addNote(lead.id, `Ready to buy: they ${sign} (${quote(body)}). Call them now: press Pause conversation, then Call.`);
  }
  // Not the bot's lead: you answer it yourself.
  if (!eligible) return 'skipped_not_eligible';
  // No answer to a first text on file (they texted first, say): a person reads this one.
  if (!consent?.yes_at) return 'skipped_no_written_consent';
  if (asksNoFollowUp(body) && !tags.includes('ai-followups-stopped')) {
    await addTag(lead.id, 'ai-followups-stopped');
    await addNote(lead.id, `AI stopped follow-ups: the lead asked not to be followed up with (${quote(body)}). The bot still answers if they text.`);
  }
  if (tags.includes('ai-needs-human')) return 'skipped_needs_human';
  if (mode === 'off') return 'bot_off';
  // An "I know them" business already said it is them, so "who is this?" during the warm-up chat is a
  // question for the bot to answer, not a wrong number (Thomas, 2026-12-12).
  const reasons = escalationReasons(body).filter((r) => !(consent?.intro && r === 'possible wrong number'));
  if (reasons.length) {
    await addTag(lead.id, 'ai-needs-human', { why: reasons[0] });
    await addNote(lead.id, `AI escalated to human: ${reasons.join('; ')}. Lead said: ${quote(body)}`);
    return 'escalated';
  }
  await startBotRun();
  return 'bot_started';
}

/** The one text a business that says "not us" or "wrong number" gets (Thomas, 2026-12-11). */
/** We already asked again once ("No, it's Thomas. Is this ...?"): a second ask-back goes to a person. @param {number} leadId */
async function askedAgain(leadId) {
  // "No, it's Thomas. ..." (an ask-back) or "It's Thomas. I saw your ad on ..." / "It's Thomas. Is this ...?" (a confused answer)
  const again = "^(No, (it's|soy) |(It's|Soy) [^ .]+\\. (I saw your ad on|Vi su anuncio en|Is this |¿Es ))";
  const [row] = await sql`select 1 from texts where lead_id = ${leadId} and direction = 'out' and body ~ ${again} limit 1`;
  return Boolean(row);
}

/** Set when a lead says the ad is not theirs; only an explicit yes (explicitInterest) opens the pitch after it. */
export const NOT_THEIR_AD_TAG = 'ai-not-their-ad';
export const NOT_THEM_TEXT = 'Sorry about that, have a good day.'; // no exclamation points (Thomas, 2026-12-12)
export const NOT_THEM_TEXT_ES = 'Disculpe la molestia, que tenga buen día.';

/**
 * Acts on the labels the bot run's AI gave answers to an "I know them" first question
 * (text_consents.reading, leadfinder/textbot.py read_answers). Called by the bot run through
 * /api/bot/send, whatever the bot's setting; each answer is claimed once ('done:<label>').
 *   them      texting opens and his warm-up question goes (or waits as a draft)
 *   not_them  one fixed "Sorry about that" text, the lead becomes Wrong number, nothing more
 *   auto      their texting system answered: a note, and the next real answer is read again
 *   other     a person reads it (Needs you)
 * @param {{ send?: any, phone?: string }} [o] `phone` limits it to one number (tests)
 */
export async function applyReadings({ send, phone = '' } = {}) {
  const rows = await sql`select c.phone, c.reading, c.reading_text_id, l.id as lead_id from text_consents c join leads l on l.id = c.lead_id
    where c.reading in ('them', 'not_them', 'auto', 'asks_back', 'other') and c.yes_at is null and (${phone} = '' or c.phone = ${phone}) order by c.reading_text_id limit 30`;
  const done = { them: 0, not_them: 0, auto: 0, asks_back: 0, other: 0 };
  for (const r of rows) {
    const [claimed] = await sql`update text_consents set reading = ${`done:${r.reading}`} where phone = ${r.phone} and reading = ${r.reading} returning *`;
    if (!claimed) continue;
    const [lead] = await sql`select * from leads where id = ${r.lead_id}`;
    const [text] = await sql`select id, body from texts where id = ${r.reading_text_id}`;
    if (!lead || !text) continue;
    // Everything they wrote since our last text, the same words the AI read (leadfinder/botsql.py NEED_READING).
    const said = await sql`select i.body from texts i where i.phone = ${r.phone} and i.direction = 'in' and i.id <= ${text.id}
        and i.id > coalesce((select max(o.id) from texts o where o.phone = ${r.phone} and o.direction = 'out' and o.id < ${text.id}), 0) order by i.id`.catch(
      logged('applyReadings: their texts', []),
    );
    const body =
      said
        .map((/** @type {any} */ x) => String(x.body || '').trim())
        .filter(Boolean)
        .join('\n') || String(text.body || '');
    const label = /** @type {'them' | 'not_them' | 'auto' | 'asks_back' | 'other'} */ (r.reading);
    done[label] += 1;
    const tags = await tagsOf(lead.id);
    const mode = await botMode().catch(logged('applyReadings: botMode()', 'off'));
    if (label === 'them' && tags.includes(NOT_THEIR_AD_TAG) && !explicitInterest(body) && !confirmsItIsThem(body)) {
      // They said the ad is not theirs. "Who is this" and "Gotcha" afterwards are not a yes: no samples, no pitch.
      await addNote(lead.id, `They said the ad is not theirs, and then wrote ${quote(body)}. That is not a yes, so nothing was sent and no sample flyers were asked for.`);
    } else if (label === 'them') {
      const opened = await recordYes(r.phone, { body, textId: text.id });
      await openFirst({
        lead,
        phone: r.phone,
        consent: claimed,
        body,
        textId: text.id,
        tags,
        mode,
        send,
        opened,
        intro: true,
        first: true,
        eligible: tags.includes('ai-outreach-eligible'),
      });
    } else if (label === 'not_them') {
      let sent = false;
      const sorry = isSpanish(body) || isSpanishAsk(claimed.wording) ? NOT_THEM_TEXT_ES : NOT_THEM_TEXT;
      if (mode === 'on') {
        const res = await deliver(lead.id, sorry, { by: 'Bot', apology: true, ...(send && { send }) });
        sent = 'ok' in res && Boolean(res.ok);
      }
      if (isAdAsk(claimed.wording)) {
        // "No" to "is this your ad?" says the AD is not theirs, not that the number is wrong (the audit,
        // 2026-12-15: Chandler's Tree said "No", then "I do own a Tree business", and was Wrong number for
        // good). The lead keeps its status, the nudges stop, and their next text is read like a first answer.
        await addTag(lead.id, 'ai-followups-stopped');
        await addTag(lead.id, NOT_THEIR_AD_TAG);
        await sql`update leads set next_follow_up = null, updated_at = now() where id = ${lead.id} and status not in ('do_not_call', 'sold')`;
        await addNote(
          lead.id,
          `The AI read their answer ${quote(body)} as "not their ad". ${sent ? `It sent "${sorry}".` : 'No text was sent (the bot is not On).'} The number is kept (it may still be the right business) and gets no nudges; if they text again, the bot reads it.`,
        );
      } else {
        await sql`update leads set status = 'bad_number', next_follow_up = null, updated_at = now() where id = ${lead.id} and status not in ('do_not_call', 'sold')`;
        await sql`insert into activities (lead_id, outcome, notes, by) values (${lead.id}, 'wrong_number', ${`Answered the first text: ${body.slice(0, 180)}`}, 'Bot')`;
        await addNote(
          lead.id,
          `The AI read their answer ${quote(body)} as "not them / wrong number". ${sent ? `It sent "${sorry}" and` : 'No text was sent (the bot is not On), and'} the lead is now Wrong number. Nothing more goes to this number.`,
        );
      }
    } else if (CONFUSED.test(body.trim()) && !(await askedAgain(lead.id))) {
      // "?" to "Hey, is this your Craigslist ad?" (Mobile Mechanic, 2026-12-14) went to a person. They
      // get who we are and which ad (with the ad picture again), once; a second "?" goes to a person.
      const [own] = await sql`select owner from leads where id = ${lead.id}`.catch(logged('applyReadings: owner', []));
      const spanish = isSpanish(body) || isSpanishAsk(claimed.wording);
      const again = confusedAgain(claimed.wording, lead.business, claimed.asked_by, own?.owner, { spanish });
      const token = isAdAsk(claimed.wording) ? await adPictureToken(lead).catch(logged('applyReadings: adPictureToken', '')) : '';
      const pictures = token ? [adPictureUrl(token)] : [];
      const res = mode === 'on' ? await deliver(lead.id, again, { by: 'Bot', apology: true, pictures, ...(send && { send }) }) : null;
      await addNote(
        lead.id,
        `They answered the first text with ${quote(body)}, so they did not follow it. ${res && 'ok' in res && res.ok ? `The bot answered "${again}"${pictures.length ? ' with the ad picture again' : ''}` : `The bot would answer "${again}" (not sent: the bot is not On)`} and reads their next answer the same way.`,
      );
    } else if (label === 'asks_back' && !(await askedAgain(lead.id))) {
      // "Is this Michael?" (California Custom Electric, 2026-12-12): our first name and the question
      // again, once. Their next answer is read like the first one.
      const [own] = await sql`select owner from leads where id = ${lead.id}`.catch(logged('applyReadings: owner', []));
      const again = askAgain(claimed.wording, claimed.asked_by, own?.owner, { spanish: isSpanish(body) || isSpanishAsk(claimed.wording) });
      const res = mode === 'on' ? await deliver(lead.id, again, { by: 'Bot', apology: true, ...(send && { send }) }) : null;
      await addNote(
        lead.id,
        `They answered the first text with ${quote(body)}, asking back who we are. ${res && 'ok' in res && res.ok ? `The bot answered "${again}"` : `The bot would answer "${again}" (not sent: the bot is not On)`} and reads their next answer the same way.`,
      );
    } else if (label === 'auto') {
      await addNote(lead.id, `The AI read ${quote(body)} as an automatic message from their texting system, so nothing was sent. The bot waits for a person to answer.`);
    } else {
      await addTag(lead.id, 'ai-needs-human', { why: 'their answer to the first text needs a person' });
      await addNote(lead.id, `The AI could not tell what their answer ${quote(body)} to "${claimed.wording}" means, so nothing was sent. Please read it.`);
    }
  }
  return done;
}
