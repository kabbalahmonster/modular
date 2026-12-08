#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = await readFile(join(root, 'index.html'), 'utf8');
const refs = [...html.matchAll(/<(?:script|link)\b[^>]+(?:src|href)="([^"]+)"/g)]
  .map(match => match[1]).filter(ref => !/^(?:[a-z]+:|#|\/\/)/i.test(ref));

assert(refs.length >= 50, `expected split asset graph, found ${refs.length} references`);
assert.equal(new Set(refs).size, refs.length, 'index.html contains duplicate asset references');
for (const ref of refs) await stat(join(root, ref));

const scripts = refs.filter(ref => ref.endsWith('.js'));
for (const script of scripts) {
  const result = spawnSync(process.execPath, ['--check', join(root, script)], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${script} failed syntax check:\n${result.stderr}`);
}

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'DOM ids must be unique');
for (const id of ['app', 'stage', 'scene', 'wires', 'splash', 'bar', 'palette', 'insp', 'expov', 'libov']) {
  assert(ids.includes(id), `missing required app-shell id: ${id}`);
}

const scriptOrder = scripts.join('\n');
for (const ordered of ['00-core.js', '01-music-clock.js', '02-audio-engine.js', 'modules/00-oscillator.js', '19-codecs.js', '23-boot.js', '24-mobile.js']) {
  assert(scriptOrder.includes(ordered), `missing ordered subsystem: ${ordered}`);
}

assert(html.includes('window.MODULAR_CONFIG = {/*CONFIG*/};'), 'runtime configuration marker changed');
console.log(`PASS structure: ${refs.length} assets, ${scripts.length} ordered scripts, ${ids.length} unique DOM ids`);
