import { isSpanish } from '@/lib/lang';

/**
 * A red asterisk after a business name when its ad is written in Spanish, so the caller knows to
 * call in Spanish. Spanish leads go through the same Call today list as every other lead.
 * @param {{ lead: { post_text?: string | null } }} props
 */
export default function SpanishMark({ lead }) {
  if (!isSpanish(lead.post_text)) return null;
  return (
    <abbr className="spanish-mark" title="Spanish ad: call in Spanish">
      *
    </abbr>
  );
}
