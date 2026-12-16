import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { startWorkflow, kickOn } from './dispatch';
import { cleanMessage, isWorking, PER_HOUR, STUCK_WORDS, titleOf } from './aiChatRules.js';
import { ensureSchema } from './schema';
import { paused } from './settings';

// The flyer chat at /ai (owner only). Each message is saved with an empty reply; the "Flyer chat" GitHub
// run (leadfinder/aichat.py) writes the reply with Claude Sonnet on the setup token and, when asked for a
// flyer, makes it with the same flyer maker the paid orders use. Nothing here polls a heavy row: the
// page asks for one small reply row (and the names of its files, never their bytes) while a reply is
// being written, and a file is read only when it is played or downloaded.

/** @param {string} by @param {string} text @param {number} chatId 0 starts a new chat */
export async function send(by, text, chatId) {
  const body = cleanMessage(text);
  if (!body) return { error: 'Type a message first.', status: 400 };
  if (!kickOn()) return { error: 'The flyer chat is not set up: the app cannot start GitHub runs (GITHUB_REPO and GITHUB_DISPATCH_TOKEN in Vercel).', status: 503 };
  await ensureSchema();
  if (await paused()) return { error: 'Everything is paused (Settings > Pause everything), so the flyer chat is off too. Turn the pause off to use it.', status: 409 };
  const [{ n }] = await sql`select count(*)::int as n from ai_messages where role = 'user' and created_at > now() - interval '1 hour'`;
  if (n >= PER_HOUR) return { error: "That's a lot of messages this hour. Try again a little later.", status: 429 };
  let id = Number(chatId) || 0;
  if (id) {
    const [c] = await sql`select id from ai_chats where id = ${id}`;
    if (!c) return { error: 'That chat is gone. Start a new one.', status: 404 };
    // One reply at a time: the next message waits for the flyer being made.
    const [open] =
      await sql`select 1 from ai_messages where chat_id = ${id} and role = 'assistant' and status in ('queued', 'working') and created_at > now() - interval '40 minutes' limit 1`;
    if (open) return { error: 'Claude is still answering the last message.', status: 409 };
  } else {
    [{ id }] = await sql`insert into ai_chats (title, created_by) values (${titleOf(body)}, ${by}) returning id`;
  }
  const ref = randomBytes(18).toString('base64url');
  await sql`insert into ai_messages (chat_id, role, content) values (${id}, 'user', ${body})`;
  await sql`insert into ai_messages (chat_id, role, ref, status) values (${id}, 'assistant', ${ref}, 'queued')`;
  if (!(await startWorkflow('ai-chat.yml', { ref }, 'flyer chat run'))) {
    await sql`update ai_messages set status = 'failed', content = 'GitHub would not start the run. Try again in a minute.' where ref = ${ref}`;
    return { error: 'GitHub would not start the run. Try again in a minute.', status: 502, chat: id };
  }
  return { chat: id, ref };
}

/** @param {any[]} files @returns {Record<string, { token: string, kind: string, label: string }[]>} the files of each message */
const byMessage = (files) => {
  /** @type {Record<string, any[]>} */
  const out = {};
  for (const f of files) (out[String(f.message_id)] ||= []).push({ token: f.token, kind: f.kind, label: f.label });
  return out;
};

/** One reply's progress: a single small row and the names of its files. @param {string} ref */
export async function progress(ref) {
  const [m] = await sql`select id, status, content, created_at from ai_messages where ref = ${String(ref).slice(0, 64)}`;
  if (!m) return { status: 'missing', content: '', files: [] };
  const files = await sql`select message_id, token, kind, label from ai_files where message_id = ${m.id} and kind in ('clean', 'sample') order by id`.catch(() => []);
  const stuck = (m.status === 'queued' || m.status === 'working') && !isWorking(m);
  return { status: stuck ? 'failed' : m.status, content: stuck ? STUCK_WORDS : m.content, files: byMessage(files)[String(m.id)] || [] };
}

export async function chatList() {
  await ensureSchema();
  return sql`select id, title, created_at from ai_chats order by id desc limit 40`;
}

/** A chat's messages, and the names of the files of each (never the bytes). @param {number} chatId */
export async function chatOf(chatId) {
  const [chat] = await sql`select id, title from ai_chats where id = ${chatId}`;
  if (!chat) return null;
  const messages = await sql`select id, role, ref, content, status, created_at from ai_messages where chat_id = ${chatId} order by id`;
  const files = await sql`select f.message_id, f.token, f.kind, f.label from ai_files f join ai_messages m on m.id = f.message_id
                          where m.chat_id = ${chatId} and f.kind in ('clean', 'sample') order by f.id`;
  const names = byMessage(files);
  return {
    ...chat,
    messages: messages.map((/** @type {any} */ m) => {
      const stuck = (m.status === 'queued' || m.status === 'working') && !isWorking(m);
      return { id: Number(m.id), role: m.role, ref: m.ref, content: stuck ? STUCK_WORDS : m.content, status: stuck ? 'failed' : m.status, files: names[String(m.id)] || [] };
    }),
  };
}

/** A file's bytes for the owner. @param {string} token */
export async function fileOf(token) {
  const [f] = await sql`select media_type, data, label, kind from ai_files where token = ${token} and kind in ('clean', 'sample')`;
  return f || null;
}
