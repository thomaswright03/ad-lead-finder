// A person's own daily goal of calls made (My profile). The rules have no database in them and
// are tested (test/goal.test.mjs); lib/goal.js keeps the number and counts today's calls.

export const GOAL_MIN = 1;
export const GOAL_MAX = 500;
/** The quick picks under the box. */
export const GOAL_PICKS = [20, 30, 50, 75];

/**
 * What was typed, as a goal: a whole number of calls from 1 to 500, or why not.
 * @param {unknown} typed
 * @returns {{ goal: number } | { error: string }}
 */
export function readGoal(typed) {
  const text = String(typed ?? '').trim();
  if (!/^\d{1,4}$/.test(text)) return { error: 'Type a whole number of calls, like 30.' };
  const goal = Number(text);
  if (goal < GOAL_MIN || goal > GOAL_MAX) return { error: `Pick a number from ${GOAL_MIN} to ${GOAL_MAX}.` };
  return { goal };
}

/**
 * How far along today is, in numbers and in words.
 * @param {number} made calls logged today
 * @param {number | null} goal
 */
export function goalProgress(made, goal) {
  if (!goal) return { share: 0, reached: false, left: 0, words: made === 1 ? '1 call logged today. Set a goal to aim for.' : `${made} calls logged today. Set a goal to aim for.` };
  const left = Math.max(0, goal - made);
  const reached = made >= goal;
  const over = made - goal;
  const words = reached
    ? over > 0
      ? `Goal reached, and ${over} more on top.`
      : 'Goal reached. Nice work.'
    : made === 0
      ? `${goal} to go. The first call is the hardest.`
      : left === 1
        ? 'One more call to go.'
        : `${left} to go.`;
  return { share: Math.min(1, made / goal), reached, left, words };
}
