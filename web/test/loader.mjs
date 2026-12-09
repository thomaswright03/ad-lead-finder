// Lets plain `node --test` load the calling app's lib files, which use Next's import style:
// "@/lib/x" for the site root and imports without ".js".
import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
  import { existsSync } from 'node:fs';
  import { fileURLToPath, pathToFileURL } from 'node:url';
  const root = ${JSON.stringify(new URL('../', import.meta.url).href)};
  export async function resolve(spec, ctx, next) {
    let s = spec.startsWith('@/') ? new URL(spec.slice(2), root).href : spec;
    if (/^next\\/[\\w-]+$/.test(s)) s += '.js'; // next/headers, next/navigation: Next's own files end in .js
    if ((s.startsWith('.') || s.startsWith('file:')) && !/\\.[cm]?js$|\\.json$/.test(s)) {
      const url = new URL(s, ctx.parentURL);
      for (const ext of ['.js', '/index.js']) {
        if (existsSync(fileURLToPath(url.href + ext))) return next(url.href + ext, ctx);
      }
    }
    return next(s, ctx);
  }
`),
);
