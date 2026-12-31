// Copies the two files every part of the system shares into the website and the calling app, as
// plain modules, so each app builds on its own (each Vercel project only sees its own folder):
//   prices.json    -> web/lib/prices.js,    site/lib/prices.js     (the one price list)
//   db/schema.sql  -> web/lib/schemaSql.js, site/lib/schemaSql.js  (the one database schema)
//   shared/statusCore.js -> web/lib/statusCore.js, site/lib/statusCore.js  (the /admin status page's common half)
//   shared/StatusView.js -> web/components/StatusView.js, site/app/admin/StatusView.js  (how that page looks)
//   shared/eslint.config.mjs -> web/eslint.config.mjs, site/eslint.config.mjs  (the lint rules)
//   area-codes.json -> web/lib/areaCodes.js  (the area codes we call and text)
//   shared/urls.js, shared/dispatch.js, shared/videoResponse.js, shared/dbRetry.js -> web/lib, site/lib  (the apps' addresses; starting a GitHub run; videos phones can play; trying a new database connection)
// Run after changing either file:   node scripts/sync-shared.mjs
// Tests (tests/test_prices.py, tests/test_schema.py, tests/test_shared.py) fail when a copy differs.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = (from) => `// Made by scripts/sync-shared.mjs from ${from} at the top of the repository. Do not edit here:
// change ${from} and run \`node scripts/sync-shared.mjs\`. A test fails when this copy differs.
`;
const prices = JSON.parse(readFileSync(join(root, 'prices.json'), 'utf8'));
const schema = readFileSync(join(root, 'db', 'schema.sql'), 'utf8');
const version = createHash('sha256').update(schema).digest('hex').slice(0, 16);
const core = readFileSync(join(root, 'shared', 'statusCore.js'), 'utf8');
const view = readFileSync(join(root, 'shared', 'StatusView.js'), 'utf8');
const lint = readFileSync(join(root, 'shared', 'eslint.config.mjs'), 'utf8');
const areas = JSON.parse(readFileSync(join(root, 'area-codes.json'), 'utf8'));
const plain = ['urls.js', 'dispatch.js', 'videoResponse.js', 'dbRetry.js'].map((f) => [f, readFileSync(join(root, 'shared', f), 'utf8')]);
writeFileSync(join(root, 'web', 'lib', 'areaCodes.js'), `${HEAD('area-codes.json')}export const CALL_AREA_CODES = ${JSON.stringify(areas.call_area_codes)};\n`);
const VIEW = { web: 'web/components/StatusView.js', site: 'site/app/admin/StatusView.js' };
for (const app of ['web', 'site']) {
  writeFileSync(join(root, app, 'lib', 'statusCore.js'), `${HEAD('shared/statusCore.js')}${core}`);
  for (const [f, text] of plain) writeFileSync(join(root, app, 'lib', f), `${HEAD(`shared/${f}`)}${text}`);
  mkdirSync(join(root, ...VIEW[app].split('/').slice(0, -1)), { recursive: true });
  writeFileSync(join(root, VIEW[app]), `${HEAD('shared/StatusView.js')}${view}`);
  writeFileSync(join(root, app, 'eslint.config.mjs'), `${HEAD('shared/eslint.config.mjs')}${lint}`);
  writeFileSync(join(root, app, 'lib', 'prices.js'), `${HEAD('prices.json')}export const PRICE_LIST = ${JSON.stringify(prices, null, 2)};\n`);
  writeFileSync(
    join(root, app, 'lib', 'schemaSql.js'),
    `${HEAD('db/schema.sql')}export const SCHEMA_VERSION = '${version}';\nexport const SCHEMA_SQL = ${JSON.stringify(schema)};\n`,
  );
}
console.log(
  `copied prices.json, area-codes.json, shared/statusCore.js, urls.js, dispatch.js, videoResponse.js, dbRetry.js and db/schema.sql (version ${version}) into web/lib and site/lib`,
);
