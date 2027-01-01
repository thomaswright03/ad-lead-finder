// The words of the Get Started help: the welcome card shown on a first visit, the guided tour of
// Call today, and the Get Started page (app/start/page.js). No database here, so it can be tested
// alone. Every entry says who it is for, so a salesperson is never shown an owner-only page.
//
// who: 'owner' (signed in with the app's password), 'partner' (a person set to Partner on Payouts)
// or 'person' (a salesperson). An entry or step without `only` is for everyone.

/** @typedef {'owner' | 'partner' | 'person'} Who */

/** @param {{ only?: Who[] }} x @param {Who} who */
const isFor = (x, who) => !x.only || x.only.includes(who);

// ---- Welcome ----------------------------------------------------------------------------------

/** The page the welcome and tour start on: a partner's My work, everyone else's Call today. @param {Who} who */
export const tourHome = (who) => (who === 'partner' ? '/work' : '/');

/** @param {Who} who */
export function welcomeFor(who) {
  // A partner closes the businesses the bot warmed up and grows past buyers (Thomas, 2026-12-11), so
  // their welcome is about My work, not today's call list.
  if (who === 'partner') {
    return {
      title: 'Welcome to Lead calls',
      line: 'The texting bot finds out who is interested in a better flyer for their ads. You call those people and close the sale.',
      things: [
        { icon: 'phone', text: 'Start on My work. It lists your three jobs and how many businesses are waiting in each.' },
        { icon: 'chat', text: 'Read what they texted the bot before you call. Every conversation is in Messages.' },
        { icon: 'money', text: 'Send the pay link while they are on the phone. The flyer is made and emailed to them by itself.' },
      ],
    };
  }
  return {
    title: 'Welcome to Lead calls',
    line: 'This app helps you call local businesses that run weak Facebook and Instagram ads, and sell them a better flyer.',
    things: [
      { icon: 'phone', text: 'Call the businesses on today’s list, then tap what happened.' },
      { icon: 'chat', text: 'Let the texting bot follow up, take the order and send the pay link.' },
      who === 'owner'
        ? { icon: 'money', text: 'Watch the orders, the results and what you owe your people.' }
        : { icon: 'money', text: 'Track your leads and your share of each flyer you sell.' },
    ],
  };
}

// ---- Guided tour ------------------------------------------------------------------------------
// One step per thing worth knowing on Call today, in the order a caller meets them. `sel` is the
// element that is lit up; a step whose element is not on the page (an empty queue has no call card)
// is left out. `side: true` is in the side menu, which a phone has to open first.

/** @type {{ sel: string, title: string, text: string, side?: boolean, only?: Who[] }[]} */
const STEPS = [
  // A partner's tour is on My work (tourHome), so these come first; the Call today steps below are left out there.
  {
    sel: '.work-pay',
    title: 'What a sale pays you',
    text: 'Your share of every flyer you sell, and what you have earned and sold this month.',
    only: ['partner'],
  },
  {
    sel: '.work-job:has(a[href="/closer"])',
    title: 'Start here: Interested, never bought',
    text: 'Businesses that texted back and then didn’t buy. Read what they said last, press Take it to make the lead yours, then call.',
    only: ['partner'],
  },
  {
    sel: '.work-job:has(a[href="/bot"])',
    title: 'Needs you',
    text: 'The bot stopped here because a person should answer. Take the lead, read the conversation, then text or call them.',
    only: ['partner'],
  },
  {
    sel: '.work-job:has(a[href="/offers"])',
    title: 'Grow our customers',
    text: 'Businesses that already bought a flyer. What to offer has the words for the call and the packages. If the page says Draft, check the price with the owner before you quote it.',
    only: ['partner'],
  },
  {
    sel: '.work-head a[href="/new-client"]',
    title: 'New client',
    text: 'They said yes? Type their name, cell number and order here. Their pay link is texted to them at once.',
    only: ['partner'],
  },
  {
    sel: '.side-steps',
    side: true,
    title: 'Your pipeline',
    text: 'Every sale goes through these steps, top to bottom. The number on each one is what is waiting there right now. Messages holds three of them (waiting, talking, pay link), each with its own number. Tap a step to open it.',
    only: ['owner'],
  },
  {
    sel: '.side-steps',
    side: true,
    title: 'Your pipeline',
    text: 'Where each sale is after the bot has said hello: Messages, Priority Leads, Flyer made and Payout. The number on each one is what is there right now. Tap a step to open it.',
    only: ['partner'],
  },
  {
    sel: '.side-steps',
    side: true,
    title: 'Your pipeline',
    text: 'Your part of each sale, top to bottom: Call, Messages and Payout. Messages shows how many of your leads are waiting, talking with the bot, or have the pay link. The numbers count only your own leads. Tap a step to open it.',
    only: ['person'],
  },
  { sel: '.pagehead .how', title: 'How calling works', text: 'Call the business, tap what happened, and the next one appears. That is the whole job on this page.' },
  {
    sel: '.pagehead .progress',
    title: 'Today so far',
    text: 'How many calls are left today and how many you have done. Set a daily goal on My profile and it shows here too.',
  },
  {
    sel: '.lead-in .cc-reach',
    title: 'Call, and see their ad',
    text: 'Tap Call and your phone dials them. “See their ads” opens the ad they are running now, so you know what to talk about.',
  },
  { sel: '.lead-in .cc-say', title: 'What to say', text: 'A short script for the call. Read it as it is, or say it in your own words.' },
  {
    sel: '.lead-in .cc-outcome',
    title: 'Tap what happened',
    text: 'After the call, tap Answered or Didn’t Answer, then what happened. Interested hands them to the texting bot. A wrong tap can be undone for 10 seconds.',
  },
  {
    sel: '.lead-in .cc-more',
    title: 'More about this lead',
    text: 'Their ad, what is weak about it, and its tags. If a name or number is wrong, the owner or a partner fixes it.',
  },
  { sel: 'main .list', title: 'Up next', text: 'The businesses after this one. Follow-ups that are due come first. Tap one to open its page.' },
  {
    sel: '.side-steps a.side-link[href="/texts"]',
    side: true,
    title: 'Messages',
    text: 'Once they say yes, the bot texts them and takes the order. Every reply lands in the inbox here, and “Needs you” means the bot wants a person.',
    only: ['owner', 'partner'],
  },
  {
    sel: '.side-steps a.side-link[href="/texts"]',
    side: true,
    title: 'Messages',
    text: 'Once they say yes, the bot texts them and takes the order. You can read your own leads’ conversations here, and you answer the ones the bot marks “Needs you”.',
    only: ['person'],
  },
  {
    sel: '.side-steps a.side-link[href="/priority"]',
    side: true,
    title: 'Priority Leads',
    text: 'The Facebook Campaign 5.0 and 6.0 businesses that texted the bot, the most texts first, to call and close. Interested asks what happened and when to call back; at that time they come back to the top.',
    only: ['owner'],
  },
  {
    sel: '.side-steps a.side-link[href="/priority"]',
    side: true,
    title: 'Priority Leads',
    text: 'The hottest conversations, the most texts first. The owner’s Auto Send leads stay the owner’s until they go quiet or need a person, so ask before you call one from here.',
    only: ['partner'],
  },
  {
    sel: '.side-steps a[href="/flyers"]',
    side: true,
    title: 'Flyer made',
    text: 'After they pay, the flyer is made and emailed to them by itself, usually in 2 to 15 minutes.',
    only: ['owner', 'partner'],
  },
  {
    sel: '.side-steps a[href="/payouts"]',
    side: true,
    title: 'Payout',
    text: 'Your share of each flyer you sold. It asks for your password before it opens.',
    only: ['person', 'partner'],
  },
  {
    sel: '.side-steps a[href="/payouts"]',
    side: true,
    title: 'Payout',
    text: 'What you owe each of your people for the flyers they sold. It asks for your PIN before it opens.',
    only: ['owner'],
  },
  {
    sel: '.side-help',
    side: true,
    title: 'Get Started',
    text: 'Every feature explained in plain words. You can watch this tour again from there any time.',
  },
];

/** @param {Who} who */
export const tourFor = (who) => STEPS.filter((s) => isFor(s, who)).map(({ only: _only, ...s }) => s);

// ---- Get Started page -------------------------------------------------------------------------

/** @typedef {{ id: string, name: string, what: string, how: string[], tip?: string, only?: Who[] }} Entry */

/** @type {{ id: string, name: string, entries: Entry[] }[]} */
const GUIDE = [
  {
    id: 'first',
    name: 'Start here',
    entries: [
      {
        id: 'partner-day',
        name: 'Your day in five steps',
        what: 'What to do each time you sign in.',
        how: [
          'Open My work. It is the first page you see.',
          'Open Needs you and answer anyone waiting for a person.',
          'Open Interested, never bought. Read what each business said last, then press Take it on the ones worth a call.',
          'Call them, and log what happened on the lead’s conversation with Log this call.',
          'When someone says yes, open New client and send the pay link before you hang up.',
        ],
        tip: 'Skip anyone whose texts say stop or a firm no, even if they are on the list.',
        only: ['partner'],
      },
      {
        id: 'partner-bot',
        name: 'What the bot does before you call',
        what: 'So you know what a business has already seen.',
        how: [
          'The bot texts a business to ask if an ad is theirs. If they say yes, it sends sample flyers made for them and asks which one they like.',
          'It answers questions, takes orders and sends pay links by itself.',
          'When you call, text or email a lead, the bot leaves that lead alone for good, so the follow-up is yours.',
          'After they pay, the flyer is made and emailed to them, usually in 2 to 15 minutes.',
        ],
        only: ['partner'],
      },
      {
        id: 'partner-more',
        name: 'They want more than a flyer',
        what: 'The flyer opens the door. Many businesses really want more customers.',
        how: [
          'If they ask about getting more leads or customers, open their lead page.',
          'Open “Interested in more than flyers”, add their name and email if you have them, and press Send to the contract app.',
          'Nothing goes to them yet. A person checks the trade, city and price in the contract app before the contract is emailed.',
        ],
        only: ['partner'],
      },
    ],
  },
  {
    id: 'around',
    name: 'Finding your way',
    entries: [
      {
        id: 'menu',
        name: 'The menu and the pipeline',
        what: 'To see where every business is, from found to paid, and jump to any step.',
        how: [
          'The menu on the left lists the steps a sale goes through, in order: Find leads, Call, Messages, Priority Leads, Flyer made and Payout. Messages holds three stages, each with its own number: First text (waiting for an answer), Order by text (talking with the bot) and Pay (has the pay link). Salespeople see their own part: Call, Messages and Payout, counting only their own leads.',
          'The small line under each step says what is waiting there now. A red dot means something there needs you.',
          'Tap a step to open it. The tabs across the top are that step’s pages.',
          'On a phone, tap the ☰ button in the top left corner to open the menu.',
        ],
        tip: 'On a computer, the arrow at the top of the menu folds it into a narrow strip to give the page more room.',
        only: ['owner', 'person'],
      },
      {
        id: 'menu-partner',
        name: 'The menu and the pipeline',
        what: 'To see where every business is, from the first text to paid, and jump to any step.',
        how: [
          'The menu on the left lists the steps a sale goes through, in order: Messages, Priority Leads, Flyer made and Payout. Messages holds three stages, each with its own number: waiting for an answer, talking with the bot, and has the pay link.',
          'My work, above them, has your three jobs.',
          'The small line under each step says what is waiting there now. A red dot means something there needs you.',
          'Tap a step to open it. The tabs across the top are that step’s pages.',
          'On a phone, tap the ☰ button in the top left corner to open the menu.',
        ],
        tip: 'On a computer, the arrow at the top of the menu folds it into a narrow strip to give the page more room.',
        only: ['partner'],
      },
      {
        id: 'theme',
        name: 'Light and dark look',
        what: 'To make the app light, dark, or match your device.',
        how: ['Near the bottom of the menu, tap Theme.', 'Each tap moves to the next choice: Auto, Light, Dark.'],
        tip: 'Auto follows your phone or computer’s own setting.',
      },
    ],
  },
  {
    id: 'calling',
    name: 'Calling',
    entries: [
      {
        id: 'call-today',
        name: 'Call today',
        what: 'Your list of businesses to call today, best ones first.',
        how: [
          'Open Call in the menu. It is also the first page you see after signing in.',
          'The big card at the top is the business to call now. “Up next” lists the rest.',
          'Call them, tap what happened, and the next business moves up.',
          'The ring at the top right shows how many are left and how many you have done today.',
        ],
        tip: 'Follow-ups that are due today come before new leads. New leads are added as the lead finder finds them.',
        only: ['owner', 'person'],
      },
      {
        id: 'call-card',
        name: 'Making a call',
        what: 'Everything you need for one call, in one card.',
        how: ['Tap “See their ads” to look at the ad they are running now.', 'Tap the green Call button. Your phone dials the number.', 'Follow “What to say” while you talk.'],
        tip: 'A grey “Taken” button means another caller has this lead open, or it is someone else’s lead. That way nobody phones a business twice.',
      },
      {
        id: 'what-happened',
        name: 'Logging what happened',
        what: 'To record how the call went, so the app knows what to do next.',
        how: [
          'Tap Answered or Didn’t Answer.',
          'Tap what happened. The small line under each button says what it does, for example “Back in the queue tomorrow”.',
          'To keep a note, tap “Add a note” first. You can also pick a follow-up date there; left blank, the usual wait is used.',
        ],
        tip: 'With a keyboard: A for Answered, D for Didn’t Answer, then the number of the button. Tapped the wrong one? Press Undo on the bar at the bottom within 10 seconds.',
      },
      {
        id: 'interested',
        name: 'Interested: hand it to the texting bot',
        what: 'When they say yes to getting a text, so the bot follows up for you.',
        how: [
          'On the call, ask if you can text them some examples.',
          'If they say yes, tap Answered, then Interested.',
          'When the 10 seconds to undo are up, the bot sends them the first text.',
        ],
        tip: 'Only tap Interested when they really said yes to texts. Between 8 PM and 8 AM the first text waits until morning.',
      },
      {
        id: 'buy-now',
        name: 'Wants to buy now',
        what: 'To take an order on the phone and give them a pay link.',
        how: [
          'Tap Answered, then Wants to buy now.',
          'Pick the package and fill in the boxes with them, then tap Take the order.',
          'Their pay link is texted to them (and emailed, if you typed an email). Ask them to open it while you are still on the phone. Copy link is there too.',
          'Tap Done when you hang up.',
        ],
        tip: 'Never take a card number on the phone. They always pay on the secure payment page the link opens.',
      },
      {
        id: 'email-requested',
        name: 'Requested an email',
        what: 'When they would rather get an email than a text.',
        how: [
          'Tap Answered, then Requested an email.',
          'Type the email address they give you.',
          'Tap Save and send email. The first email goes out within about 15 seconds, and their replies show on the Emails tab.',
        ],
        tip: 'If the app says the address can’t get email, read it back to them. If it really is what they said, tap Bad email and they are called again tomorrow.',
      },
      {
        id: 'lead-page',
        name: 'A lead’s own page',
        what: 'To see everything about one business in one place.',
        how: [
          'Tap a business name anywhere in the app.',
          'Open “More about this lead” for their ad, what is weak about it, and their tags.',
          'The owner or a partner fixes a wrong name, phone number or email with Edit details.',
          'History lists every call, text and note so far.',
        ],
      },
      {
        id: 'ownership',
        name: 'Your leads and the shared pool',
        what: 'So two people never call the same business.',
        how: [
          'While you have a lead open on Call today, it is held for you and others see “Taken by” your name.',
          'Once you log a call on a lead, its callbacks and follow-ups are yours, and others see it as your lead.',
          'If you do not follow up for 3 days after the follow-up day, it goes back to the shared pool. Call today warns you before that happens.',
          'A follow-up day you pick can be from today up to 30 days ahead.',
          'Salespeople can’t log calls, notes or tags on someone else’s lead.',
          'Each lead shows “Lead’s time”, the time where the business is (by its area code). Before 8 AM or after 8 PM there it is marked After hours with a *, and salespeople get no Call button and can’t log a call until 8 AM their time.',
        ],
        only: ['owner', 'person'],
      },
      {
        id: 'ownership-partner',
        name: 'Your leads',
        what: 'So two people never call the same business.',
        how: [
          'A lead is yours once you press Take it, or call, text or email the business yourself.',
          'The ones you took and have not sold yet are listed on Interested, never bought. Every lead of yours is on My profile.',
          'Each lead shows “Lead’s time”, the time where the business is. Call between 8 AM and 8 PM there.',
        ],
        only: ['partner'],
      },
      {
        id: 'no-phone',
        name: 'No phone',
        what: 'Businesses with no phone number found, to reach on their Facebook or Instagram page instead.',
        how: ['Open Call, then the No phone tab.', 'Open their page from the card and message them yourself.', 'Come back and tap what happened, for example Message sent.'],
        only: ['owner'],
      },
      {
        id: 'dnc',
        name: 'Do Not Call check',
        what: 'Keeps you from calling numbers on the National Do Not Call Registry.',
        how: [
          'Numbers on the list are kept out of Call today by themselves.',
          'A lead marked “Needs a Do Not Call check” has its Call button hidden until it is checked.',
          'Open Call, then the Do Not Call tab, to see where your leads stand.',
        ],
        tip: 'Tapping DO NOT CONTACT AGAIN on a call puts that number on your own no-call list for good. Only the Undo right after the tap takes it back.',
        only: ['owner'],
      },
      {
        id: 'dnc-owner',
        name: 'Updating the Do Not Call list',
        what: 'To keep the registry list fresh, as the law requires.',
        how: [
          'Download a fresh list for your area codes from the registry at least every 31 days.',
          'Open Call, then Do Not Call, and import it under “Run the check”.',
          'New leads are checked against it as they come in, until you import the next one.',
        ],
        tip: 'The page tells you when the next download is due.',
        only: ['owner'],
      },
    ],
  },
  {
    id: 'leads',
    name: 'Finding leads',
    entries: [
      {
        id: 'find',
        name: 'Found today and All leads',
        what: 'To see the new businesses that were found and search every lead.',
        how: [
          'The lead finder looks for businesses with weak ads by itself.',
          'Open Find leads in the menu. Found today shows what is new.',
          'All leads lets you search by business, phone or city, and filter by status.',
          'The owner or a partner can open a lead and press “Interested in more than flyers” to send it to the contract app. Flyer buyers go there by themselves.',
        ],
        only: ['owner'],
      },
      {
        id: 'import-list',
        name: 'Import a list',
        what: 'To add leads of your own.',
        how: ['Open Find leads, then Import.', 'Under “Add a list”, put one business per line, each with a name and a phone number.', 'Add them. They join Call today.'],
        tip: 'A number that is already in the app is not added twice.',
        only: ['owner'],
      },
      {
        id: 'screenshots',
        name: 'Text a screenshot of a weak ad',
        what: 'The fastest way to add a business you spot yourself.',
        how: [
          'See a weak Instagram or Facebook ad? Take a screenshot.',
          'Text the picture to the number shown on the Import page.',
          'The business goes straight to the top of Call today. The phone number is read off the ad, or found on Google Maps.',
        ],
        tip: 'Only the phones listed under “Phones that can text screenshots” on the Import page can do this. Up to 4 pictures a text.',
        only: ['owner'],
      },
    ],
  },
  {
    id: 'texts',
    name: 'Texts and emails',
    entries: [
      {
        id: 'inbox',
        name: 'Texts (the inbox)',
        what: 'To read and answer every text conversation.',
        how: [
          'Open Messages in the menu, then All conversations.',
          'Use the tabs All, Starred, Needs you and Call now, the search box, or “Filter by tag” to find one.',
          'Call now lists who texted the bot back in the last day, most replies first; "Ready to buy" ones (they asked the price, picked a flyer or gave an email) sit on top for a week. Open one, press Pause conversation, then Call.',
          'Above the list, the Today chip shows only the leads texted today (Phoenix time), and Priority rank puts whoever has sent the bot the most texts at the top.',
          'Tap a conversation. The Details panel on the right shows the business and its tags.',
          'Type in the box at the bottom and tap Send text, or start from “Use one of your scripts”.',
          'Salespeople text only their own leads, once the bot has handed them over (Needs you).',
        ],
        tip: 'A green Bot chip means the bot is handling that conversation. The owner or a partner can text into it with Step in? Their text stops the bot there. Pause conversation stops it at once without a text; Resume bot hands it back. Not interested marks a no: nothing more is sent, and Undo takes it back.',
        only: ['owner', 'partner'],
      },
      {
        id: 'my-conversations',
        name: 'Your conversations and Needs you',
        what: 'To follow your own leads’ texts with the bot, and answer the ones it hands to you.',
        how: [
          'Open Messages, then My conversations, to read every conversation your leads are having with the bot.',
          'Open Messages, then Needs you, for the ones the bot marked for a person.',
          'Only those have a text box: type your answer and tap Send text. Everything else is read only.',
        ],
        tip: 'Tap a business name anywhere to see your own lead’s page: its details, where it is, the conversation and the notes.',
        only: ['person'],
      },
      {
        id: 'needs-you',
        name: 'Bot and Needs you',
        what: 'To see what the texting bot is doing, and answer the conversations it left for a person.',
        how: [
          'Open Messages, then Bot and Needs you.',
          '“Needs you” lists conversations the bot handed over. Open one and answer it.',
          'When it is dealt with, the owner or a partner taps Give back to bot.',
          'Or tap Taken care of: write how it was handled (it goes in the notes), tick Dismiss from Needs you tab, then Submit. The bot stays out of it, and it comes back to Needs you if they text again.',
          'If the bot wrote a text for a person to check, the owner or a partner edits it if they like, then taps Send the bot’s text or Dismiss.',
        ],
        tip: 'The bot only texts businesses tagged OK to text. When they go quiet it nudges them after 23 hours and once more 3 days later.',
        only: ['owner', 'partner'],
      },
      {
        id: 'training',
        name: 'Training the bot',
        what: 'To teach the texting bot how you would answer a lead.',
        how: [
          'Open Messages, then Training.',
          'You see one real text from a lead, the texts before it and what the bot sent back.',
          'Type what you would have sent and tap Save my reply, or tap Skip when there is nothing to teach.',
          'Your saved replies are listed below it. Edit one, or Remove it so the bot stops using it.',
        ],
        tip: 'Before each reply the bot reads a few of your saved replies, the same kind of chat first and the newest first. Phone numbers, emails, links and business names are taken out.',
        only: ['owner'],
      },
      {
        id: 'closer',
        name: 'Interested, never bought',
        what: 'To close businesses that texted back with interest, then went quiet without buying.',
        how: [
          'Open Messages, then Interested, never bought.',
          'Each row says why it is there and what they said last. Tap Take it to make the lead yours.',
          'Tagged Went quiet: call or text them. Tagged Polite no: call only, because the bot already said goodbye.',
          'A sale on a lead you took is yours, at your closer share.',
        ],
        tip: 'A business shows up 3 quiet days after the bot’s last nudge. Partners can read the owner’s “I know them” conversations (marked Read only) but can’t act on them until they answer with interest or the bot hands them to Needs you. A gold border marks the conversations that need you.',
        only: ['owner', 'partner'],
      },
      {
        id: 'priority',
        name: 'Priority Leads',
        what: 'The businesses texting the bot the most, to call while they are still interested.',
        how: [
          'Open Priority Leads in the menu. The one to call now is on top, with its texts beside it.',
          'After the call, tap Answered or Didn’t Answer, then what happened.',
          'Interested asks what happened and when to call back. At that time they come back to the top.',
        ],
        tip: 'The owner’s Auto Send leads are the owner’s until they go quiet, need a person, or are taken. A partner can’t log a call on one before that, so ask first.',
        only: ['owner', 'partner'],
      },
      {
        id: 'work',
        name: 'My work',
        what: 'A partner’s home: the three jobs in order, and what a sale pays you.',
        how: [
          'Tap My work at the top of the menu. A partner lands here after signing in.',
          'Job 1 is growing the customers who already bought a flyer. What to offer has the packages and what to say.',
          'Job 2 is Needs you: tap Take this lead on the conversation, then answer it.',
          'Job 3 is Interested, never bought: take a lead and call it.',
          'Closed a business? Tap + New client, type their name, cell number and order, and their pay link is texted to them at once.',
        ],
        tip: 'Earned this month counts the sales credited to you since the 1st, before any are taken back.',
        only: ['owner', 'partner'],
      },
      {
        id: 'bot-mode',
        name: 'Turning the bot on or off',
        what: 'To choose how much the texting bot does by itself.',
        how: [
          'Open Messages, then Bot and Needs you.',
          'Pick Off (it sends nothing), Drafts only (it writes texts for you to send) or On (it texts by itself).',
          'Add your own phone under “Your test numbers” to try the bot on yourself first.',
        ],
        only: ['owner'],
      },
      {
        id: 'emails',
        name: 'Emails',
        what: 'To follow up with businesses that asked for an email.',
        how: [
          'Open Messages, then the Emails tab.',
          '“To email” marks a business that asked for an email but has not been sent one yet.',
          'Tap a business, write your email or pick one of your email scripts, and send it. Their replies show here too.',
          'Salespeople email only their own leads, once the bot has handed them over (Needs you).',
        ],
        tip: 'Every email gets your business name, mailing address and an unsubscribe link at the bottom by itself.',
      },
    ],
  },
  {
    id: 'money',
    name: 'Orders and money',
    entries: [
      {
        id: 'pay',
        name: 'Has the pay link',
        what: 'Businesses that got a pay link but have not paid yet.',
        how: ['Open Messages in the menu and tap Pay link.', 'Tap a conversation to see where it stands.', 'If they went quiet, send a friendly text.'],
      },
      {
        id: 'flyers',
        name: 'Flyer made (orders)',
        what: 'To see every paid order and where its flyer is.',
        how: [
          'Open Flyer made in the menu.',
          'Each row shows the business, what they bought, when they paid, the flyer, and when it was emailed to them.',
          'If an order needs a photo (none was found), the owner opens it and adds one. The page shows how to find a free one.',
        ],
        tip: 'A flyer is made and emailed by itself, usually 2 to 15 minutes after payment.',
        only: ['owner', 'partner'],
      },
      {
        id: 'payouts',
        name: 'Payouts',
        what: 'To see your share of each flyer you sold.',
        how: [
          'Open Payout in the menu and type your password to unlock it. It stays open for 10 minutes.',
          'Use the arrows to pick a month.',
          'Tap Lock Payouts when you are done.',
        ],
        tip: 'A sale is yours when the lead is yours (you logged a call on it or texted it) at the moment they pay.',
        only: ['person'],
      },
      {
        id: 'payouts-partner',
        name: 'Payouts',
        what: 'To see everyone’s share of the flyers they sold, read only.',
        how: [
          'Open Payout in the menu and type your own password to unlock it. It stays open for 10 minutes.',
          'Use the arrows to pick a month.',
          'Tap Lock Payouts when you are done.',
        ],
        tip: 'Only the owner can change a share, credit an order or record a payout.',
        only: ['partner'],
      },
      {
        id: 'payouts-owner',
        name: 'Payouts and your people',
        what: 'To add your callers and pay them their share.',
        how: [
          'Open Payout in the menu and type your PIN. It stays open for 10 minutes.',
          'Under “Add a person”, add a caller with their share. A promo code of their own works only once you make them a partner.',
          'Each month, see what each person sold and record a payout when you pay them.',
          'Orders under “Not credited to anyone” can be given to the right person.',
        ],
        tip: 'Tap Lock Payouts when you step away from the computer.',
        only: ['owner'],
      },
    ],
  },
  {
    id: 'results',
    name: 'Results',
    entries: [
      {
        id: 'results',
        name: 'Results',
        what: 'To see how many leads turn into texts, replies and paid orders.',
        how: ['Open Results in the menu.', 'Pick a time span at the top.', 'Tap a number to see which businesses it counts.'],
        tip: '“Where leads stop” shows the step where most businesses drop off.',
      },
      {
        id: 'ask-ai',
        name: 'Ask AI',
        what: 'To ask a question about your numbers in plain words.',
        how: ['Open Results and tap Ask AI.', 'Pick a suggested question or type your own.', 'Wait about a minute for the answer.'],
        only: ['owner'],
      },
      {
        id: 'bottleneck',
        name: 'Bottleneck',
        what: 'To see which number is holding your revenue back: leads a day, texts a day, texts per sale or price.',
        how: ['Open Bottleneck in the menu.', 'Type in your numbers or drag the sliders.', 'Look for the red clamp on the hose: that number is the limit.'],
        tip: 'Under each number is what one more of it adds to a month.',
        only: ['owner', 'partner'],
      },
      {
        id: 'goals',
        name: 'Goals',
        what: 'To see the flyer outreach goals for January 1, how many leads to text each week, and whether you are on track.',
        how: [
          'Open Goals in the menu.',
          'Read the line that says On track or Behind, and how many to text a day.',
          'Tap a week on the chart, or its card, to bring that week forward.',
        ],
        only: ['owner', 'partner'],
      },
      {
        id: 'bot-report',
        name: 'Bot report',
        what: 'A daily summary of what the texting bot did.',
        how: ['Open Results, then the Bot report tab.', 'Read the day in brief, the numbers, who is waiting on you, and what to improve.'],
        only: ['owner', 'partner'],
      },
      {
        id: 'records',
        name: 'Old records',
        what: 'To delete records that are past the time your privacy policy keeps them.',
        how: ['Open Results, then the Old records tab.', 'See what is past its period.', 'Delete it with the PIN.'],
        tip: 'Deleting cannot be undone. Nothing is deleted by itself; an email reminds you on the first of each month.',
        only: ['owner'],
      },
    ],
  },
  {
    id: 'account',
    name: 'Your account',
    entries: [
      {
        id: 'profile',
        name: 'My profile',
        what: 'Your leads, your daily goal, how you get paid, and your password.',
        how: [
          'Open My profile in the menu.',
          'Set a daily call goal and watch your progress there.',
          'See your leads and where each one is.',
          'Add an email or phone, pick how you want to be paid, and change your password.',
        ],
        tip: 'Add an email or phone, so you can reset your password if you forget it.',
        only: ['person', 'partner'],
      },
      {
        id: 'profiles-owner',
        name: 'Profiles and View as',
        what: 'To see the app exactly as one of your people sees it.',
        how: ['Open My profile in the menu.', 'Pick a person to see their leads and goal.', 'Tap View as to see their whole app. Tap Back to admin to return.'],
        tip: 'Anything you save while viewing is recorded under your own name, never theirs.',
        only: ['owner'],
      },
      {
        id: 'leadership',
        name: 'Leadership',
        what: 'Who leads the team, with a photo, a short bio, what each person handles and how to reach them. Everyone has a title next to their name: Owner, Partner or Salesperson.',
        how: ['Open Leadership in the menu.', 'Tap Call, Text or Email on a card to reach that person.'],
        tip: 'Only people signed in to the app see this page.',
        only: ['person'],
      },
      {
        id: 'leadership-edit',
        name: 'Your Leadership card',
        what: 'Your photo, bio, what you handle and how the team can reach you, on the Leadership page.',
        how: ['Open Leadership in the menu.', 'Tap Edit my card under your card.', 'Change what you want and tap Save.'],
        tip: 'A new partner is asked to fill this in before using anything else.',
        only: ['owner', 'partner'],
      },
      {
        id: 'sign-in',
        name: 'Signing in and out',
        what: 'To keep your account safe.',
        how: [
          'Tap Sign out at the bottom of the menu when you are done on a shared computer.',
          'Forgot your password? Tap “Forgot your password?” on the sign-in page. A link is sent to your email or phone.',
        ],
        only: ['person', 'partner'],
      },
      {
        id: 'pause-partner',
        name: 'Pause everything',
        what: 'An emergency stop if something is going wrong.',
        how: [
          'Open Messages, then Bot and Needs you.',
          'Tap Pause everything. Every text, order, payment page and scheduled run stops at once.',
          'Only the owner can turn it back on, and the owner sees that you pressed it.',
        ],
        only: ['partner'],
      },
    ],
  },
  {
    id: 'owner',
    name: 'Settings',
    entries: [
      {
        id: 'settings',
        name: 'Settings',
        what: 'Switches and setup for the whole app.',
        how: [
          'Open Settings in the menu.',
          'Pause everything stops every text, order, payment page and scheduled run at once.',
          'Edit your email scripts and the bot’s email nudges.',
          'Hold flyer emails if flyers start coming out wrong.',
          'See what partners did, sign every browser out, and check the database backup and setup.',
        ],
        only: ['owner'],
      },
    ],
  },
];

/** The Get Started page for this person: the groups, each with only the entries meant for them. @param {Who} who */
export const guideFor = (who) => GUIDE.map((g) => ({ ...g, entries: g.entries.filter((e) => isFor(e, who)) })).filter((g) => g.entries.length > 0);
