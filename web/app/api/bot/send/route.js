import { spendBotToken } from '@/lib/botToken';
import { botMode, botTables, sendQueued } from '@/lib/bot';
import { sendQueuedEmails } from '@/lib/emails';
import { applyReadings } from '@/lib/inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// The bot run calls this when it has queued texts. It proves itself with a one-time token it
// wrote into the database a moment ago, so there is no extra password to set up or leak.
/** @param {Request} req */
export async function POST(req) {
  await botTables();
  if (!(await spendBotToken(req))) return new Response('No', { status: 401 });
  // First: the AI's reading of answers to "I know them" first questions (any bot setting).
  const firstAnswers = await applyReadings();
  const texts = await sendQueued();
  // The bot's email answers go out too, only while it is On (lib/emails.js checks the Pause switch).
  const emails = (await botMode()) === 'on' ? await sendQueuedEmails() : { sent: 0 };
  return Response.json({ ...texts, emails, firstAnswers });
}
