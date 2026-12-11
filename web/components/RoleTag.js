import { TITLES } from '@/lib/leaderRules';

// The title badge beside a person's name (Thomas, 2026-12-10): Owner, Partner or Salesperson.
// Plain markup with no hooks, so server and browser components can both show it.
const CLASS = { [TITLES.owner]: 'owner', [TITLES.partner]: 'partner', [TITLES.sales]: 'sales' };

/** @param {{ title: string }} props */
export default function RoleTag({ title }) {
  if (!title) return null;
  return <span className={`role-tag role-${CLASS[title] || 'sales'}`}>{title}</span>;
}
