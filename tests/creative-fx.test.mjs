#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/scripts/02-audio-engine.js', import.meta.url), 'utf8');
const modules = await readFile(new URL('../src/scripts/modules/05b-creative-fx.js', import.meta.url), 'utf8');
const palette = await readFile(new URL('../src/scripts/10-palette.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
for (const name of ['swarm', 'space', 'resonate', 'glacier']) {
  assert(modules.includes(`DEFS.${name} =`), `${name} module definition exists`);
  assert(palette.includes(`'${name}'`), `${name} is present in the FX palette`);
}
assert(index.indexOf('05b-creative-fx.js') < index.indexOf('10-palette.js'), 'Creative FX load before palette construction');
const tick = String.fromCharCode(96), prefix = 'const WORKLET_SRC = ' + tick;
const start = source.indexOf(prefix), end = source.indexOf(tick + ';', start + prefix.length);
assert(start >= 0 && end > start, 'WORKLET_SRC template not found');
const processors = new Map();
class MockWorkletProcessor { constructor() { this.port = { onmessage: null, postMessage() {} }; } }
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentFrame', source.slice(start + prefix.length, end))(
  MockWorkletProcessor, (name, Type) => processors.set(name, Type), 48000, 0
);

for (const name of ['swarm', 'space', 'resonate', 'glacier']) assert(processors.has(name), `${name} processor registered`);

const params = Type => Object.fromEntries(Type.parameterDescriptors.map(d => [d.name, new Float32Array([d.defaultValue])]));
const block = (fn, input) => {
  const out = [new Float32Array(128), new Float32Array(128)];
  fn([input], [out]);
  for (const ch of out) for (const x of ch) assert(Number.isFinite(x), 'DSP emitted a non-finite sample');
  return out;
};
const energy = out => out.reduce((s, ch) => s + ch.reduce((a, x) => a + x * x, 0), 0);

{
  const Type = processors.get('swarm'), fx = new Type(), p = params(Type); p.mix[0] = .8;
  let e = 0, phase = 0;
  for (let b = 0; b < 24; b++) {
    const x = new Float32Array(128); for (let i = 0; i < 128; i++) { x[i] = Math.sin(phase); phase += 2 * Math.PI * 220 / 48000; }
    e += energy(block((I, O) => fx.process(I, O, p), [x, x]));
  }
  assert(e > 1, 'SWARM produces an audible finite stereo signal');
}

for (const name of ['space', 'resonate']) {
  const Type = processors.get(name), fx = new Type(), p = params(Type); p.mix[0] = 1;
  let tail = 0;
  for (let b = 0; b < 110; b++) {
    const x = new Float32Array(128); if (b === 0) x[0] = 1;
    const out = block((I, O) => fx.process(I, O, p), [x, x]); if (b > 20) tail += energy(out);
  }
  assert(tail > 1e-8, `${name.toUpperCase()} sustains an impulse tail`);
}

{
  const Type = processors.get('glacier'), fx = new Type(), p = params(Type); p.mix[0] = 1;
  let phase = 0, frozenEnergy = 0;
  for (let b = 0; b < 36; b++) {
    const x = new Float32Array(128);
    if (b < 16) for (let i = 0; i < 128; i++) { x[i] = .5 * Math.sin(phase); phase += 2 * Math.PI * 330 / 48000; }
    if (b === 16) p.freeze[0] = 1;
    const out = block((I, O) => fx.process(I, O, p), [x, x]); if (b > 24) frozenEnergy += energy(out);
  }
  assert(frozenEnergy > 1e-6, 'GLACIER retains spectral energy after its input stops');
}

console.log('PASS creative FX: registration, finite output, tails and spectral freeze');
