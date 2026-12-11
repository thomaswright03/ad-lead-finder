// Pure words and rules for the keeping periods, with no database, so they can be tested alone.
// How long each kind of record is kept. The same periods are written on the site's privacy page
// (site/app/privacy/page.js): change both together. Nothing is deleted automatically: once a
// month the owner gets an email saying what is past its period, and deletes it on the Old records
// page with the PIN.
import { appUrl as ownUrl } from './urls';

export const GROUPS = [
  {
    id: 'orders',
    years: 2,
    title: 'Orders and the files customers uploaded',
    rule: '2 years after the order',
    note: 'Deletes the order, the ad and photos they uploaded, and the flyers. Stripe keeps its own record of the payment, which is your sales record for taxes.',
  },
  {
    id: 'leads',
    years: 1,
    title: 'Leads who never bought',
    rule: '1 year after the last contact',
    note: 'Deletes the lead with its notes and call history. Their texts stay until the texts are 5 years old. Leads marked Do not contact are not touched.',
  },
  {
    id: 'texts',
    years: 5,
    title: 'Texts, emails and permission records',
    rule: '5 years',
    note: 'Deletes texts and emails older than 5 years with their pictures, and a permission record once the number has had no text for 5 years.',
  },
  {
    id: 'stops',
    years: 10,
    title: 'Do-not-contact list',
    rule: '10 years',
    note: 'Deletes stop requests and Do not contact leads older than 10 years. Arizona asks for this list to be kept 10 years, so nothing shows here before then.',
  },
];

const appUrl = () => ownUrl({ self: true });

/** The monthly reminder, as plain text: what is past its period and exactly what to do. */
export function reminderText(groups, url = appUrl()) {
  const due = groups.filter((g) => g.count > 0);
  const day = (d) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const lines = ['Monthly records check', '', 'Your privacy policy says how long each kind of record is kept. This is the monthly check of what is past its period.', ''];
  if (!due.length) {
    lines.push('Nothing is past its period this month. There is nothing to do.', '');
  } else {
    lines.push('PAST THEIR PERIOD NOW');
    for (const g of due) lines.push(`- ${g.title}: ${g.count} (kept ${g.rule}; the oldest is from ${day(g.oldest)})`);
    lines.push(
      '',
      'WHAT TO DO',
      `1. Open ${url}/records and sign in.`,
      '2. Each line above has a "Delete these" button there. Press it and type your 4-digit PIN.',
      '3. The page then shows 0 for that line. That is all.',
      '',
      'Deleting cannot be undone. If you need a record for a dispute or a tax question, save it first.',
      '',
    );
  }
  lines.push('THE PERIODS');
  for (const g of groups) lines.push(`- ${g.title}: ${g.rule}`);
  lines.push(
    '',
    'Also once a month: a customer who asked you to delete their information should have had an answer within 30 days. Check your inbox for any you have not answered.',
  );
  return lines.join('\n');
}
