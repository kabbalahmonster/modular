#!/usr/bin/env node
/** Build the dependency-free web/native bundle into www/. */
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const sourceIndex = join(root, 'index.html');

const exists = path => stat(path).then(() => true, () => false);
const slash = path => path.split('\\').join('/');
async function filesUnder(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await filesUnder(path, base));
    else if (entry.isFile()) out.push(slash(relative(base, path)));
  }
  return out;
}

function localAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(/<(?:script|link)\b[^>]+(?:src|href)="([^"]+)"/g)) {
    const ref = match[1];
    if (!/^(?:[a-z]+:|#|\/\/)/i.test(ref)) found.add(ref.split(/[?#]/)[0]);
  }
  return [...found];
}

const indexSource = await readFile(sourceIndex, 'utf8');
const config = JSON.parse(await readFile(join(root, 'modular.config.json'), 'utf8'));
if (typeof config.shareBase !== 'string') throw new TypeError('modular.config.json: shareBase must be a string');
if (config.shareBase && !/^https:\/\//.test(config.shareBase)) {
  throw new TypeError('modular.config.json: shareBase must be empty or an https:// URL');
}

const assets = localAssets(indexSource);
const missing = [];
for (const asset of assets) if (!(await exists(join(root, asset)))) missing.push(asset);
if (missing.length) throw new Error(`Missing assets referenced by index.html:\n${missing.join('\n')}`);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const configBody = JSON.stringify(config).slice(1, -1);
const builtIndex = indexSource.replace('/*CONFIG*/', configBody);
if (builtIndex === indexSource && configBody) throw new Error('index.html is missing the /*CONFIG*/ build marker');
await writeFile(join(out, 'index.html'), builtIndex);

for (const name of ['manifest.webmanifest', 'src', 'icons']) {
  const from = join(root, name);
  if (await exists(from)) await cp(from, join(out, name), { recursive: true });
}

const bundled = ['index.html', 'manifest.webmanifest'];
for (const name of ['src', 'icons']) {
  const dir = join(out, name);
  if (await exists(dir)) bundled.push(...(await filesUnder(dir, out)));
}
const uniqueBundled = [...new Set(bundled)].sort();
const hash = createHash('sha256');
for (const name of uniqueBundled) hash.update(name).update(await readFile(join(out, name)));
const swSource = await readFile(join(root, 'sw.js'), 'utf8');
hash.update(swSource);
const revision = hash.digest('hex').slice(0, 16);
const shell = ['./', ...uniqueBundled.map(path => './' + slash(path))];
const builtSw = swSource
  .replace('/*BUILD_ASSETS*/', shell.map(JSON.stringify).join(',\n  '))
  .replace('/*BUILD_REV*/', revision);
if (builtSw === swSource || builtSw.includes('/*BUILD_ASSETS*/') || builtSw.includes('/*BUILD_REV*/')) {
  throw new Error('sw.js is missing a build marker');
}
await writeFile(join(out, 'sw.js'), builtSw);

console.log(`Built ${relative(process.cwd(), out) || 'www'} (${uniqueBundled.length + 1} files, revision=${revision}, shareBase=${config.shareBase || 'file export'})`);
