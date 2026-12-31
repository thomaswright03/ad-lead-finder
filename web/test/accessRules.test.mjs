// What a salesperson may do (Thomas, 2026-12-11): lib/accessRules.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { followUpRefusal, lastFollowDay, leadRefusal, needsYouRefusal, tagRefusal } from '../lib/accessRules.js';

const now = new Date('2026-12-11T18:00:00Z');
const later = new Date('2026-12-11T18:10:00Z');

test('a salesperson works only their own leads and pool leads nobody else holds', () => {
  assert.equal(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: null }, now }), '');
  assert.equal(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: ' drew ' }, now }), '');
  assert.match(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: 'Sam' }, now }), /Sam's lead/);
  assert.match(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: null, held_by: 'Sam', held_until: later }, now }), /Sam has this lead open/);
  assert.equal(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: null, held_by: 'Sam', held_until: now }, now: later }), '', 'an expired hold');
  assert.equal(leadRefusal({ level: 'sales', me: 'Drew', lead: { owner: null, held_by: 'Drew', held_until: later }, now }), '');
});

test('the owner and partners are never refused a lead', () => {
  for (const level of ['owner', 'partner']) assert.equal(leadRefusal({ level, me: 'Thomas', lead: { owner: 'Sam', held_by: 'Sam', held_until: later }, now }), '');
});

test('a salesperson texts or emails by hand only their own lead under Needs you', () => {
  const mine = { owner: 'Drew' };
  assert.equal(needsYouRefusal({ level: 'sales', me: 'Drew', lead: mine, tags: ['ai-needs-human'] }, 'text'), '');
  assert.match(needsYouRefusal({ level: 'sales', me: 'Drew', lead: mine, tags: [] }, 'text'), /Needs you/);
  assert.match(needsYouRefusal({ level: 'sales', me: 'Drew', lead: { owner: 'Sam' }, tags: ['ai-needs-human'] }, 'email'), /your own leads/);
  assert.match(needsYouRefusal({ level: 'sales', me: 'Drew', lead: { owner: null }, tags: ['ai-needs-human'] }, 'text'), /your own leads/);
  assert.equal(needsYouRefusal({ level: 'partner', me: 'Pat', lead: { owner: 'Sam' }, tags: [] }, 'text'), '');
});

test("a salesperson does not change the bot's tags, but may block texts", () => {
  assert.equal(tagRefusal('sales', 'ai-opted-out', true), '');
  assert.notEqual(tagRefusal('sales', 'ai-opted-out', false), '');
  assert.notEqual(tagRefusal('sales', 'ai-outreach-eligible', true), '');
  assert.notEqual(tagRefusal('sales', 'ai-needs-human', false), '');
  assert.notEqual(tagRefusal('sales', 'ai-liability-flag', false), '');
  assert.equal(tagRefusal('sales', 'hot', true), '');
  assert.equal(tagRefusal('partner', 'ai-needs-human', false), '');
});

test('a follow-up day is from today to 30 days ahead', () => {
  assert.equal(followUpRefusal('', '2026-12-11'), '');
  assert.equal(followUpRefusal('2026-12-11', '2026-12-11'), '');
  assert.equal(followUpRefusal('2027-01-10', '2026-12-11'), '');
  assert.match(followUpRefusal('2026-12-07', '2026-12-11'), /past/);
  assert.match(followUpRefusal('2027-01-11', '2026-12-11'), /30 days/);
  assert.match(followUpRefusal('2099-01-01', '2026-12-11'), /30 days/);
  assert.match(followUpRefusal('soon', '2026-12-11'), /not a date/);
  assert.equal(lastFollowDay('2026-12-11'), '2027-01-10');
});

test('a salesperson gets their own tabs: no Find leads, Do Not Call, No phone, Bot, Priority Leads or Flyer made', async () => {
  const { tabsFor, SALES_HIDDEN_STEPS } = await import('../lib/steps.js');
  const keys = (place, level) => tabsFor(place, level).map(([k]) => k);
  assert.deepEqual(keys('find', 'sales'), []);
  assert.deepEqual(keys('call', 'sales'), ['calls']);
  // Messages (First text, Order by text and Pay as one place, Thomas 2026-12-11).
  assert.deepEqual(keys('inbox', 'sales'), ['texts', 'needs', 'emails']);
  assert.equal(tabsFor('inbox', 'sales').find(([k]) => k === 'texts')?.[1], 'My conversations');
  assert.deepEqual(keys('results', 'sales'), ['report']);
  assert.deepEqual(keys('inbox', 'owner'), ['texts', 'bot', 'closer', 'emails', 'training']);
  assert.deepEqual(keys('inbox', 'partner'), ['texts', 'bot', 'closer', 'emails']);
  assert.deepEqual(SALES_HIDDEN_STEPS, ['find', 'priority', 'flyer']);
});

test('a partner gets no Find leads or Call, keeps the rest, and the owner keeps everything (Thomas, 2026-12-31)', async () => {
  const { PARTNER_HIDDEN_TABS, TABS, hiddenSteps, tabsFor } = await import('../lib/steps.js');
  assert.deepEqual(hiddenSteps('partner'), ['find', 'call']);
  assert.deepEqual(hiddenSteps('owner'), []);
  for (const place of ['find', 'call']) assert.deepEqual(tabsFor(place, 'partner'), []);
  for (const place of ['priority', 'flyer', 'payout', 'work', 'results']) assert.ok(tabsFor(place, 'partner').length, place);
  assert.equal(tabsFor('call', 'owner').length, TABS.call.length);
  // Hiding a tab is not enough: each page sends a partner away itself.
  const { readFileSync } = await import('node:fs');
  /** @type {Record<string, string>} */
  const page = { new: 'app/leads/page.js', leads: 'app/leads/page.js', import: 'app/import/page.js', cant: 'app/cant-text/page.js', dnc: 'app/dnc/page.js' };
  for (const key of PARTNER_HIDDEN_TABS) assert.match(readFileSync(new URL(`../${page[key] || 'components/Queue.js'}`, import.meta.url), 'utf8'), /await partnerAway\(\)/, key);
});

test("pictures and flyers: a salesperson opens their own, touched and un-owned leads, never someone else's", async () => {
  const { maySeeLead } = await import('../lib/accessRules.js');
  assert.equal(maySeeLead({ level: 'sales', me: 'Ana', lead: { owner: 'Ben' } }), false);
  assert.equal(maySeeLead({ level: 'sales', me: 'Ana', lead: { owner: 'Ben' }, touched: true }), true);
  assert.equal(maySeeLead({ level: 'sales', me: 'ana', lead: { owner: 'Ana' } }), true);
  assert.equal(maySeeLead({ level: 'sales', me: 'Ana', lead: { owner: null } }), true);
  assert.equal(maySeeLead({ level: 'sales', me: 'Ana', lead: null }), false);
  assert.equal(maySeeLead({ level: 'partner', me: 'Pat', lead: { owner: 'Ben' } }), true);
  assert.equal(maySeeLead({ level: 'owner', me: 'Thomas', lead: null }), true);
});
