/** Where a lead came from, as a short tag for the calling app (Thomas, 2026-12-14: tag Craigslist and
 * Facebook leads). The lead search's Facebook leads have no source; screenshot leads are Facebook ads too.
 * @param {{ source?: string | null, page_id?: string | null, ad_library_url?: string | null }} lead
 * @returns {{ key: string, label: string } | null}
 */
export function leadSource(lead) {
  const source = String(lead?.source || '');
  const page = String(lead?.page_id || '');
  if (source === 'craigslist' || page.startsWith('cl:')) return { key: 'craigslist', label: 'Craigslist' };
  if (source === 'maps' || page.startsWith('gm:')) return { key: 'maps', label: 'Google Maps' };
  if (source === 'license' || page.startsWith('nb:')) return { key: 'license', label: 'New business' };
  if (source === 'import' || page.startsWith('import:')) return { key: 'import', label: 'Imported' };
  if (source === 'screenshot' || !source) return { key: 'facebook', label: 'Facebook' };
  return null;
}
