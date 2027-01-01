'use client';

import { useState } from 'react';
import BuyNow from './BuyNow';

// The New client page's form (Thomas, 2026-12-11). "Done" after a pay link clears it for the next one.
/** @param {{ packages: { id: string, name: string, price: string, promo: string, qty: number }[], code: string }} props */
export default function NewClient({ packages, code }) {
  const [n, setN] = useState(0);
  return <BuyNow key={n} fresh leadId={0} packages={packages} code={code} service="" email="" business="" phone="" onBack={() => setN((k) => k + 1)} />;
}
