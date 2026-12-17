'use client';

import CallOutcome from './CallOutcome';
import InterestedForm from './InterestedForm';
import PriorityBuy from './PriorityBuy';

// The call card's "What happened?" on Priority Leads (Thomas, 2026-12-17): the same Answered and
// Didn't Answer cards and buttons, except Interested (what happened + a call back) and Wants to buy
// now (a popup: changes first, or straight to the filled-in order form).
/**
 * @param {{ outcome: Omit<import('react').ComponentProps<typeof CallOutcome>, 'special'>, zone: string | null, remind: { phone: string, on: boolean },
 *   buy: Omit<import('react').ComponentProps<typeof PriorityBuy>, 'onBack'> }} props
 */
export default function PriorityOutcome({ outcome, zone, remind, buy }) {
  return (
    <CallOutcome
      {...outcome}
      special={{
        interested: (back) => <InterestedForm leadId={outcome.leadId} business={buy.business} zone={zone} remind={remind} onBack={back} />,
        buy_now: (back) => <PriorityBuy {...buy} onBack={back} />,
      }}
    />
  );
}
