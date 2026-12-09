import { factProblems } from './flyerDone';

const WEEK = 7 * 24 * 3600 * 1000;

/**
 * The week's quality check: every paid flyer finished in the last 7 days, newest first, with the
 * fact check's verdict ('passed', 'held' or 'not checked' for flyers made before the check existed),
 * and the share that passed. The orders page lists a sample of them with the order's facts beside
 * each flyer, so the owner can look over real delivered flyers, not just the golden test set.
 */
export function weeklyQuality(orders, now = Date.now(), sample = 5) {
  const made = (orders || [])
    .filter((o) => o.status === 'paid' && o.flyer?.status === 'done' && o.flyer.madeAt && now - new Date(o.flyer.madeAt).getTime() <= WEEK)
    .sort((a, b) => new Date(b.flyer.madeAt).getTime() - new Date(a.flyer.madeAt).getTime())
    .map((o) => ({ order: o, verdict: o.flyer.check == null ? 'not checked' : factProblems(o).length ? 'held' : 'passed', problems: factProblems(o) }));
  const checked = made.filter((m) => m.verdict !== 'not checked');
  const passed = checked.filter((m) => m.verdict === 'passed').length;
  return {
    total: made.length,
    checked: checked.length,
    passed,
    rate: checked.length ? Math.round((passed / checked.length) * 100) : null,
    sample: made.slice(0, sample),
  };
}
