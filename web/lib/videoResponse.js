// Made by scripts/sync-shared.mjs from shared/videoResponse.js at the top of the repository. Do not edit here:
// change shared/videoResponse.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
// A stored video, answered the way phones need it. iPhone Safari asks a video for byte ranges
// ("Range: bytes=0-1" first) and will not play one whose server only ever sends the whole file: it shows a
// crossed-out play button (Locks & Keys, 2026-12-15: the sample flyer in the conversation "didn't load").
// So a Range request gets 206 with just those bytes, and every answer says Accept-Ranges: bytes.

/**
 * Answers a request for a video of `size` bytes. `read(start, length)` gives those bytes, so a caller can
 * read only them from the database (Neon's free plan counts every byte sent).
 * @param {Request} req
 * @param {number} size
 * @param {(start: number, length: number) => Promise<Uint8Array>} read
 * @param {string} type  e.g. 'video/mp4'
 * @param {Record<string, string>} [headers]  more headers (Cache-Control, ...)
 */
export async function rangeResponse(req, size, read, type, headers = {}) {
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', ...headers };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.get('range') || '').trim());
  // No range, or a form we don't do (several ranges): the whole file.
  if (!m) return new Response(/** @type {BodyInit} */ (await read(0, size)), { headers: { ...base, 'Content-Length': String(size) } });
  let start;
  let end;
  if (m[1] === '') {
    // "bytes=-500": the last 500 bytes
    const n = Number(m[2]);
    if (!n) return unsatisfiable(size, base);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return unsatisfiable(size, base);
  return new Response(/** @type {BodyInit} */ (await read(start, end - start + 1)), {
    status: 206,
    headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
  });
}

/** The same, for a video already read whole. @param {Request} req @param {Uint8Array} data @param {string} type @param {Record<string, string>} [headers] */
export const videoResponse = (req, data, type, headers = {}) => rangeResponse(req, data.length, async (start, length) => data.subarray(start, start + length), type, headers);

/** @param {number} size @param {Record<string, string>} base */
const unsatisfiable = (size, base) => new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
