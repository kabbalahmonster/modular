#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const engine = await readFile(new URL('../src/scripts/02-audio-engine.js', import.meta.url), 'utf8');
const moduleSource = await readFile(new URL('../src/scripts/modules/00b-grains.js', import.meta.url), 'utf8');
const assets = await readFile(new URL('../src/scripts/03-sample-assets.js', import.meta.url), 'utf8');
const palette = await readFile(new URL('../src/scripts/10-palette.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');

assert(moduleSource.includes('DEFS.grains ='), 'GRAINS module definition exists');
assert(palette.includes("'grains'"), 'GRAINS is present in the sound-source palette');
assert(index.indexOf('03-sample-assets.js') < index.indexOf('00b-grains.js'), 'sample store loads before GRAINS');
assert(index.indexOf('00b-grains.js') < index.indexOf('10-palette.js'), 'GRAINS loads before palette construction');
assert(assets.includes("indexedDB.open(DB_NAME"), 'samples use IndexedDB rather than localStorage');
assert(assets.includes("crypto.subtle.digest('SHA-256'"), 'sample assets are content-addressed');
assert(assets.includes("type: 'modular-portable-patch'"), 'portable patch manifest exists');
assert(assets.includes("name: 'patch.json'"), 'portable patch includes a patch manifest');

{
  const hs = assets.indexOf('  const SHA_K'), he = assets.indexOf('  async function sha256', hs);
  const hash = new Function(assets.slice(hs, he) + '\nreturn sha256Fallback(new TextEncoder().encode("abc"));')();
  assert.equal(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'LAN-safe SHA-256 fallback matches the standard vector');
  const zs = assets.indexOf('  function zip(files)'), ze = assets.indexOf('  async function exportPatch', zs);
  const portable = new Function('Blob', `const MAX_BUNDLE=256*1024*1024,enc=new TextEncoder(),dec=new TextDecoder();${assets.slice(zs, ze)};return {zip,unzip};`)(Blob);
  const made = portable.zip([{ name: 'patch.json', data: new TextEncoder().encode('{"ok":true}') }, { name: 'assets/test.raw', data: new Uint8Array([0, 1, 2, 255]) }]);
  const round = portable.unzip(await made.arrayBuffer());
  assert.equal(new TextDecoder().decode(round.get('patch.json')), '{"ok":true}', 'portable manifest survives ZIP round-trip');
  assert.deepEqual([...round.get('assets/test.raw')], [0, 1, 2, 255], 'portable sample bytes survive ZIP round-trip');
}

const tick = String.fromCharCode(96), prefix = 'const WORKLET_SRC = ' + tick;
const start = engine.indexOf(prefix), end = engine.indexOf(tick + ';', start + prefix.length);
assert(start >= 0 && end > start, 'WORKLET_SRC template found');
const processors = new Map();
class MockWorkletProcessor { constructor() { this.port = { onmessage: null, postMessage() {} }; } }
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentFrame', engine.slice(start + prefix.length, end))(
  MockWorkletProcessor, (name, Type) => processors.set(name, Type), 48000, 0
);
assert(processors.has('grains'), 'GRAINS AudioWorklet processor registered');

const Type = processors.get('grains'), synth = new Type();
const params = Object.fromEntries(Type.parameterDescriptors.map(d => [d.name, new Float32Array([d.defaultValue])]));
params.mode[0] = 0; params.level[0] = 1;
const sample = new Float32Array(4096);
for (let i = 0; i < sample.length; i++) sample[i] = Math.sin(i * 2 * Math.PI * 220 / 48000);
synth.port.onmessage({ data: { type: 'sample', rate: 48000, channels: [sample, sample] } });
synth.port.onmessage({ data: { type: 'trigger', at: 0, vel: 1, dur: .2 } });
let energy = 0;
for (let b = 0; b < 12; b++) {
  const out = [[new Float32Array(128), new Float32Array(128)]];
  synth.process([], out, params);
  for (const ch of out[0]) for (const x of ch) { assert(Number.isFinite(x), 'GRAINS emitted a non-finite sample'); energy += x * x; }
}
assert(energy > 1, 'GRAINS produces audible finite stereo output from a transferred sample');

console.log('PASS GRAINS: local assets, portable bundle contract and finite DSP output');
