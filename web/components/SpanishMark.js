import { isSpanish } from '@/lib/lang';

/**
 * The word "Spanish" after a business name when its ad is written in Spanish, so the caller knows
 * to call in Spanish. (It was a bare asterisk with a hover note, which a phone never shows and which
 * sat beside the After hours star: review round 18.) Spanish leads go through the same Call today list as every other lead.
 * @param {{ lead: { post_text?: string | null } }} props
 */
export default function SpanishMark({ lead }) {
  if (!isSpanish(lead.post_text)) return null;
  return (
    <span className="spanish-mark" title="Spanish ad: call in Spanish">
      Spanish
    </span>
  );
}
