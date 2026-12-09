import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The area-code and Do Not Call rule as the owner set it on 2026-12-08 (PR 49, lib/areas.js and
// lib/dnc.js): outside numbers are called with a note and no check; screenshot leads skip the check.
// The pages that state it must say exactly that, once, with real quotes.
const page = (p) => readFileSync(new URL(`../app/${p}`, import.meta.url), 'utf8');
const OLD = /saved for later|never called|only our area codes are called|Do Not Call check still applies|We call and text only/;

test('the Do Not Call page states the current rule once, with real quotes', () => {
  const src = page('dnc/page.js');
  assert.doesNotMatch(src, OLD);
  assert.doesNotMatch(src, /[^&]ldquo;|[^&]rdquo;/); // a broken entity shows as raw text
  const intro = src.match(/<p className="muted">([\s\S]*?)<\/p>/)[1].replace(/\s+/g, ' '); // layout-only line breaks
  assert.match(intro, /called and texted like any other lead, marked &ldquo;Outside area codes&rdquo;, with no registry check/);
  assert.match(intro, /screenshots skip the check/);
  assert.equal(intro.match(/Outside area codes/g).length, 1);
});

test('the Import page states the current rule for screenshot leads', () => {
  const src = page('import/page.js');
  assert.doesNotMatch(src, OLD);
  assert.match(src, /Screenshot leads skip the Do Not Call check/);
  assert.match(src, /still called and texted, marked\s+&ldquo;Outside area codes&rdquo;/);
});
