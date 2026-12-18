'use client';
import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

// Priority Leads (Thomas, 2026-12-17): keeps the lead being called on screen. The page re-reads itself
// every 30 seconds (components/Live.js), and a lead that texts again moves to the top; with its id in
// the address (?l=) the card you are on stays until you log what happened, then the next one comes up.
/** @param {{ id: string }} props the lead's long random id (leads.ref) */
export default function PinLead({ id }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const now = params.get('l');
  useEffect(() => {
    if (now !== String(id)) router.replace(`${path}?l=${id}`, { scroll: false });
  }, [id, now, path, router]);
  return null;
}
