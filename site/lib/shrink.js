// Runs in the browser only (canvas). Used by the order form and by the Orders page's photo upload.
// Phone photos are 5 to 10 MB each. Shrink them in the browser so the whole order sends quickly
// and fits in one request; 1800 px on the long side is plenty for a 1080 px wide flyer.
export async function shrink(file, max = 1800) {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    if (!blob || (blob.size >= file.size && scale === 1)) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file; // a format the browser can't draw: send it as it is
  }
}

/** Can this file be opened as a picture? A file named .png that is really something else cannot.
 * HEIC (iPhone photos) is let through even where this browser can't draw it: the flyer maker can.
 * @param {File} file */
export async function canOpen(file) {
  if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) return true;
  try {
    const img = await createImageBitmap(file);
    img.close?.();
    return true;
  } catch {
    return false;
  }
}

export async function shrinkInput(e, limit) {
  const input = e.target;
  const files = [...input.files].slice(0, limit);
  if (!files.length || typeof DataTransfer === 'undefined') return;
  const dt = new DataTransfer();
  for (const f of await Promise.all(files.map((f) => shrink(f)))) dt.items.add(f);
  input.files = dt.files;
}
