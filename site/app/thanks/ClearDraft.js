'use client';

import { useEffect } from 'react';
import { DRAFT_KEY } from '../order/draft';

/** The order is placed: forget the order form's draft, so the next visit starts empty. */
export default function ClearDraft() {
  useEffect(() => { try { sessionStorage.removeItem(DRAFT_KEY); } catch {} }, []);
  return null;
}
