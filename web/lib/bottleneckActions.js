'use server';
import { salesRefused } from './access';
import { requireAuth } from './auth';
import { countsFor } from './bottleneckNow';
import { fromCounts, SPANS } from './bottleneckRules';
import { logged } from './log';

/**
 * The Bottleneck page's "use your real numbers" buttons: the page's numbers from what really
 * happened in the last day, week, month or year. For the owner and partners.
 * @param {number} span
 * @returns {Promise<{ fill?: Record<string, string>, note?: string, error?: string }>}
 */
export async function realNumbersAction(span) {
  await requireAuth();
  const refused = await salesRefused();
  if (refused) return { error: refused };
  if (!SPANS.some(([d]) => d === span)) return { error: 'Pick the last day, week, month or year.' };
  const counts = await countsFor(span).catch(logged('bottleneck: real numbers', null));
  if (!counts) return { error: 'Your numbers could not be read right now. Nothing was changed. Try again in a minute.' };
  return fromCounts(counts);
}
