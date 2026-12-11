import { roleMap } from '@/lib/leaders';
import { titleFor } from '@/lib/leaderRules';
import RoleTag from './RoleTag';

// A person's name with their title badge after it, wherever a name is shown (Thomas, 2026-12-10).
// The titles are read once per page (roleMap is cached for the request), however many names it shows.
/** @param {{ name: string, bold?: boolean }} props */
export default async function Who({ name, bold }) {
  const title = titleFor(await roleMap(), name);
  return (
    <span className="who">
      {bold ? <b>{name}</b> : name}
      <RoleTag title={title} />
    </span>
  );
}
