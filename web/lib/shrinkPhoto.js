// Phone photos can be 5 to 10 MB; shrink one in the browser so a single request carries it.
/** @param {File} file @param {number} [max] @returns {Promise<File>} */
export async function shrinkPhoto(file, max = 1800) {
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((/** @type {(b: Blob | null) => void} */ r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch {
    return file; // a kind the browser cannot open (HEIC on a computer): sent as it is, checked on the server
  }
}
