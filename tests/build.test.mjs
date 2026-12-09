#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const html = await readFile(join(out, 'index.html'), 'utf8');
const worker = await readFile(join(out, 'sw.js'), 'utf8');
const refs = [...html.matchAll(/<(?:script|link)\b[^>]+(?:src|href)="([^"]+)"/g)]
  .map(match => match[1]).filter(ref => !/^(?:[a-z]+:|#|\/\/)/i.test(ref));

assert(!html.includes('/*CONFIG*/'), 'built index still contains the config marker');
assert(!worker.includes('/*BUILD_ASSETS*/'), 'built service worker still contains the asset marker');
assert(!worker.includes('/*BUILD_REV*/'), 'built service worker still contains the revision marker');
assert.match(worker, /const CACHE = 'modular-[0-9a-f]{16}'/, 'service worker cache is not content-revisioned');
assert(!worker.includes('return hit || net'), 'service worker must not serve stale assets before checking the network');
assert(worker.includes("k.startsWith('modular-')"), 'service worker must not delete unrelated origin caches');
for (const ref of refs) {
  await stat(join(out, ref));
  assert(worker.includes(JSON.stringify('./' + ref)), `service worker does not pre-cache ${ref}`);
}
assert(worker.includes(JSON.stringify('./index.html')), 'service worker does not pre-cache index.html');
assert(worker.includes(JSON.stringify('./icons/icon-512.png')), 'service worker does not pre-cache the install icon');
console.log(`PASS build: ${refs.length} referenced assets exist and are pre-cached`);
