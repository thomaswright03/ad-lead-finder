// What a partner offers businesses that already bought a flyer (Thomas, 2026-12-11): three monthly
// packages, then a pay-per-lead package for those who say no to all three, which they must qualify
// for. DRAFT: the prices and the per-lead amounts are suggestions Thomas has not decided yet.

export const OFFER_DRAFT = true;

export const OPENER =
  'Hey, it’s {me} from Wright AI Solutions. You got a flyer from us a little while back. How did it do? … We’re now running social media for a few local businesses, so customers who see your posts, or message you at 9 PM, still end up booked. Can I tell you what that looks like?';

/** The three packages, smallest first. */
export const PACKAGES = [
  {
    key: 'flyers',
    name: 'Flyer Plan',
    price: '$59',
    per: 'a month',
    line: 'The easy yes for someone who liked their flyer.',
    gets: ['4 new flyers every month', 'Made for their slow days and deals', 'Ready to post, with captions'],
    say: 'You liked the first one. For $59 a month you get a fresh one every week, so your page never goes quiet.',
  },
  {
    key: 'social',
    name: 'Social Starter',
    price: '$199',
    per: 'a month',
    line: 'We run their Facebook and Instagram for them.',
    gets: ['3 posts a week: flyers and short reels', 'Captions and hashtags written for them', 'We post it, they do nothing', 'A one-line report every month'],
    say: 'You run the business, we run your page. Three posts a week, done for you, for $199 a month.',
    best: true,
  },
  {
    key: 'inbox',
    name: 'Social + AI Inbox',
    price: '$349',
    per: 'a month',
    line: 'Everything in Starter, plus nobody who messages them goes unanswered.',
    gets: [
      'Everything in Social Starter',
      'Our AI answers their Instagram and Facebook messages day and night',
      'It asks what they need and books the job or takes their number',
      'Missed-call text-back: a missed call gets a text in seconds',
    ],
    say: 'How many people message you after hours and never hear back? Our AI answers every one, any hour, and books them for you.',
  },
];

/** For a business that says no to all three. */
export const PER_LEAD = {
  name: 'Pay only for leads',
  price: '$25 to $60',
  per: 'a lead, by trade',
  line: 'We run their ads, posts and AI inbox. They pay only for the leads we bring them. They must qualify.',
  say: 'If a monthly fee is not for you, we have one more option: you pay only for the customers we bring you. It is not open to everyone, so let me ask you a few questions to see if you qualify.',
  lead: 'A lead is a real person who calls their tracking number, or messages them and leaves a name and number, asking about their service. Spam, job seekers, sellers and repeat callers do not count.',
  terms: [
    'They pay their ad spend straight to Meta, on their own card',
    'Card on file, billed every week for that week’s leads',
    'Every lead is counted by the tracking number and the AI inbox',
  ],
};

/** What a business needs to qualify for Pay only for leads. Ask them in this order. */
export const QUALIFIERS = [
  ['In business at least 1 year', 'with a real address and phone number'],
  ['Licensed and insured', 'where their trade needs it'],
  ['Puts at least $300 a month into ads', 'paid to Meta directly'],
  ['Answers calls and messages within about 1 hour', 'in business hours; leads they miss still count'],
  ['Uses our tracking number and AI inbox', 'so every lead is counted'],
  ['A card on file', 'billed weekly'],
  ['An average job of about $300 or more', 'so a lead is worth paying for'],
  ['Has reviews or past jobs to show', 'so they can close the leads we send'],
  ['A service area we can reach, with room for more work', 'no one-off jobs'],
];
