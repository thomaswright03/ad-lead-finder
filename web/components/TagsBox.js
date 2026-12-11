import { addLeadTag, removeLeadTag } from '@/lib/actions';
import { TAGS, tagLabel, tagsOf } from '@/lib/tags';
import { logged } from '@/lib/log';
import { seenLevel } from '@/lib/access';
import { tagRefusal } from '@/lib/accessRules';

// A lead's tags, the way GoHighLevel shows them: each one can be removed, and any tag can be added.
// The bot's own tags show in plain words ("OK to text") and explain themselves when you hover over them.
/** @param {{ leadId: number, tags?: string[], readOnly?: boolean }} props */
export default async function TagsBox({ leadId, tags, readOnly = false }) {
  const mine = tags || (await tagsOf(leadId).catch(logged('TagsBox: tagsOf()', [])));
  // A salesperson does not change the bot's own tags, except to block texts (lib/accessRules.js).
  const level = await seenLevel().catch(logged('TagsBox: seenLevel()', 'sales'));
  /** @type {Record<string, { tone?: string, what?: string }>} */
  const tagInfo = TAGS;
  if (readOnly)
    return (
      <div className="tagsbox">
        <div className="tags">
          {!mine.length && <span className="muted">No tags yet.</span>}
          {mine.map((/** @type {string} */ tag) => (
            <span key={tag} className={`tag ${tagInfo[tag]?.tone || ''}`} title={tagInfo[tag]?.what || 'Your own tag'}>
              {tagLabel(tag)}
            </span>
          ))}
        </div>
      </div>
    );
  return (
    <div className="tagsbox">
      <div className="tags">
        {!mine.length && <span className="muted">No tags yet.</span>}
        {mine.map((tag) => (
          <form key={tag} action={removeLeadTag} className={`tag ${TAGS[tag]?.tone || ''}`} title={TAGS[tag]?.what || 'Your own tag'}>
            <input type="hidden" name="lead_id" value={leadId} />
            <input type="hidden" name="tag" value={tag} />
            {tagLabel(tag)}
            {!tagRefusal(level, tag, false) && (
              <button aria-label={`Remove the ${tagLabel(tag)} tag`} title="Remove this tag">
                ×
              </button>
            )}
          </form>
        ))}
      </div>
      <form action={addLeadTag} className="addtag">
        <input type="hidden" name="lead_id" value={leadId} />
        <input name="tag" list={`tags-${leadId}`} placeholder="Add a tag" maxLength={40} autoComplete="off" required />
        <datalist id={`tags-${leadId}`}>
          {Object.keys(TAGS)
            .filter((t) => !mine.includes(t) && !tagRefusal(level, t, true))
            .map((t) => (
              <option key={t} value={tagLabel(t)} />
            ))}
        </datalist>
        <button className="btn">Add</button>
      </form>
    </div>
  );
}
