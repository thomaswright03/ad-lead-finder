'use server';

import { requireAuth } from './auth';
import { markTourSeen } from './tour';

/** The welcome was closed (tour started, or skipped): it is not shown to this person again. */
export async function tourSeenAction() {
  const s = await requireAuth();
  await markTourSeen(s);
}
