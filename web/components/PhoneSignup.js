'use client';

import { useState } from 'react';
import BuyNow from './BuyNow';

// "Signed up on the phone" in the Messages page's Details panel (Thomas, 2026-12-15), owner and partners:
// the order a business agreed to on a call, filled in from what we already know, then its pay link
// (the same order as "Wants to buy now" on the call card). With samples, the one they bought is what
// they get, unstamped, never a new one (lib/phoneSignup.js).
/** @param {{ leadId: number, packages: { id: string, name: string, price: string, qty: number }[], code: string, service: string, email: string, business: string, phone: string, samples: { n: number, url: string }[], picked: number | null, changing?: number | null }} props */
export default function PhoneSignup(props) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="btn primary full phone-signup" onClick={() => setOpen(true)}>
        Signed up on the phone
      </button>
    );
  return (
    <div className="phone-signup-form">
      <BuyNow {...props} phoneSignup onBack={() => setOpen(false)} />
    </div>
  );
}
