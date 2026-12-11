// Partner access (Thomas, 2026-12-10): a partner sees more than a salesperson but can never credit a
// sale, change a share or a payout, add or change people, view as someone, replace the Do Not Call
// list, delete an order or change Settings. Every one of those actions must stay behind requireOwner(),
// which only the owner passes (a partner signs in as a 'person'). This reads the source so a later
// change that loosens one of them fails here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/** @param {string} f */
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
/** The body of one exported function, up to the next export. @param {string} code @param {string} name */
const body = (code, name) => {
  const at = code.indexOf(`export async function ${name}(`);
  assert.ok(at >= 0, `${name} not found`);
  const next = code.indexOf('\nexport ', at + 10);
  return code.slice(at, next < 0 ? undefined : next);
};

const OWNER_ONLY = {
  'lib/actions.js': [
    'markPaidOut',
    'removeCredit',
    'giveOrderAction',
    'reassignLead',
    'changePerson',
    'addPersonAction',
    'newSetupLink',
    'setBotMode',
    'setTestNumbers',
    'setShotPhones',
  ],
  'lib/viewActions.js': ['startViewAction'],
  'lib/dncActions.js': ['dncUploadArea', 'dncReplaceList'],
  'lib/settingsActions.js': ['flyerHoldAction', 'pauseAllAction', 'signOutEverywhereAction', 'restoreTestedAction'],
  'app/flyers/[id]/actions.js': ['deleteOrder'],
};

for (const [file, names] of Object.entries(OWNER_ONLY)) {
  test(`${file}: owner-only actions stay owner-only`, () => {
    const code = src(file);
    for (const n of names) assert.match(body(code, n), /await requireOwner\(\)/, `${n} must call requireOwner()`);
  });
}

test('a partner can only pause, never resume, and it is logged', () => {
  const b = body(src('lib/settingsActions.js'), 'partnerPauseAction');
  assert.match(b, /setPaused\(true\)/);
  assert.doesNotMatch(b, /setPaused\((false|form)/);
  assert.match(b, /logPartner\(/);
});

test("deleting needs the owner's PIN, or a partner's own password, and a partner's delete is logged (Thomas, 2026-12-11)", () => {
  const code = src('lib/actions.js');
  for (const n of ['deleteLead', 'deleteOldRecords', 'clearConversation']) {
    assert.match(body(code, n), /pinOrOwnPassword\(form\)/, `${n} must check the PIN or the partner's password`);
    assert.match(body(code, n), /if \(pin\.partner\) await logPartner\(/, `${n} must log a partner's delete`);
  }
  const from = code.indexOf('async function pinOrOwnPassword(');
  assert.ok(from >= 0, 'pinOrOwnPassword not found');
  const check = code.slice(from, code.indexOf('\n}\n', from));
  assert.match(check, /level !== 'partner'\) return checkPin\(/);
  assert.match(check, /checkOwnPassword\(s\.name/);
});

test('a partner steps into bot texts with their own password and it is logged', () => {
  const b = body(src('lib/actions.js'), 'sendText');
  assert.match(b, /checkOwnPassword\(me\.name/);
  assert.match(b, /logPartner\(/);
});

test('people get a partner access level and a partner log in the schema', () => {
  const s = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8');
  assert.match(s, /alter table people add column if not exists access text not null default 'sales'/);
  assert.match(s, /create table if not exists partner_log/);
});
