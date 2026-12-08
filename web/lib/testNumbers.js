import { sql } from './db';
import { tenDigits } from './twilio';
import { readTestPhones } from './testWords.js';

// Your own phones, for trying the bot. A text to one of these numbers does not wait for 8 AM to
// 8 PM and does not need a Do Not Call check, and clearing its conversation also forgets that it
// answered the first text, so the whole thing can be run again from the top. Every other rule
// (stop requests, one first text, links) still applies. Kept in bot_settings under 'test_phones'
// as ten-digit numbers with commas, where the bot run (leadfinder/textbot.py) reads it too.
// Only the owner can change the list, with the PIN.

export { MAX_TEST_PHONES, readTestPhones } from './testWords.js';

export async function testPhones() {
  await sql`create table if not exists bot_settings (key text primary key, value text not null)`;
  const [row] = await sql`select value from bot_settings where key = 'test_phones'`;
  return readTestPhones(row?.value);
}

export async function isTestPhone(phone) {
  const ten = tenDigits(phone);
  return Boolean(ten) && (await testPhones()).includes(ten);
}

export async function saveTestPhones(phones) {
  await sql`insert into bot_settings (key, value) values ('test_phones', ${phones.join(',')})
            on conflict (key) do update set value = excluded.value`;
}
