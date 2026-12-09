#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFile(join(root, path), 'utf8');
const pkg = JSON.parse(await read('package.json'));
const manifest = await read('android/app/src/main/AndroidManifest.xml');
const vars = await read('android/variables.gradle');
const activity = await read('android/app/src/main/java/app/modular/synth/MainActivity.java');
const service = await read('android/app/src/main/java/app/modular/synth/BackgroundAudioService.java');
const config = JSON.parse(await read('capacitor.config.json'));
const launcher = await read('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml');

for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
  if (name.startsWith('@capacitor/') && name !== '@capacitor/assets') {
    assert.match(version, /^\^9\./, `${name} is not on the Capacitor 9 line`);
  }
}
assert.equal(pkg.engines.node, '>=24');
assert.match(vars, /minSdkVersion = 26/);
assert.match(vars, /compileSdkVersion = 37/);
assert.match(vars, /targetSdkVersion = 37/);
assert.match(manifest, /FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
assert.match(manifest, /foregroundServiceType="mediaPlayback"/);
assert.match(activity, /registerPlugin\(BackgroundAudioPlugin\.class\)/);
assert.match(service, /startForeground\(/);
assert.match(service, /R\.drawable\.ic_stat_modular/);
assert.equal(config.plugins.StatusBar.style, 'LIGHT', 'dark app chrome needs light status-bar icons');
assert.match(launcher, /<monochrome /, 'adaptive launcher icon needs a themed monochrome layer');
for (const path of [
  'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
  'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png',
  'android/app/src/main/res/drawable-port-xxxhdpi/splash.png',
  'android/app/src/main/res/drawable/ic_stat_modular.xml'
]) await stat(join(root, path));

console.log('PASS android: API 37 project, adaptive assets, plugins, and playback foreground service');
