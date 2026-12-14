import { leadSource } from '@/lib/leadSource';

/** A small "Facebook" / "Craigslist" / "Imported" tag beside a lead's name.
 * @param {{ lead: Record<string, any> }} props */
export default function SourceTag({ lead }) {
  const s = leadSource(lead);
  return s ? <span className={`src-tag src-${s.key}`}>{s.label}</span> : null;
}
