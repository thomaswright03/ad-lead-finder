// Which files are really pictures, judged by their first bytes and never by the type a browser claims
// (an SVG or HTML file can carry a script). Same rules as site/lib/orderCheck.js.

/** The first bytes of a real picture: JPEG, PNG, GIF, WEBP or HEIC/HEIF/AVIF. A file only named
 * .png fails, so it is never stored as a picture (round 12). @param {Uint8Array} b */
export function looksLikeImage(b) {
  const at = (/** @type {number} */ i, /** @type {string} */ s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    (b[0] === 0x89 && at(1, 'PNG')) ||
    at(0, 'GIF8') ||
    (at(0, 'RIFF') && at(8, 'WEBP')) ||
    (at(4, 'ftyp') && /^(hei[cfsx]|mif1|msf1|avif)$/.test(String.fromCharCode(...b.slice(8, 12))))
  );
}

/** The picture type its first bytes say it is ('' when it is not a picture we store). Never the type a browser claims. @param {Uint8Array} b */
export function sniffType(b) {
  const at = (/** @type {number} */ i, /** @type {string} */ s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
  if (at(0, 'GIF8')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(4, 'ftyp')) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^avi[fs]$/.test(brand)) return 'image/avif';
    if (/^(hei[cfsx]|mif1|msf1)$/.test(brand)) return 'image/heic';
  }
  return '';
}
