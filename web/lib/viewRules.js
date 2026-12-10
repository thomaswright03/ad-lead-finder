// "View as": who the app is shown for when the owner looks at it as one of their people.
// No database here; tested in test/viewAs.test.mjs. lib/auth.js reads the session and the person.

/**
 * @param {{ role: string, name: string } | null} real the session really signed in
 * @param {{ name: string } | null | undefined} person the person the view cookie names, if found
 * @returns {{ role: string, name: string, viewing?: boolean, admin?: string } | null}
 */
export function viewOf(real, person) {
  if (!real) return null;
  // Only the owner can view as someone, and only as a person who exists.
  if (real.role !== 'owner' || !person?.name) return real;
  return { role: 'person', name: person.name, viewing: true, admin: real.name };
}

export const VIEWING_BLOCKED = 'You are viewing as someone else. Go back to admin to change this.';
