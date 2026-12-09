#!/usr/bin/env node
/* Idempotent post-processing of the generated native projects (run by `npm run add:*` / `npm run sync`).
 *
 *   iOS      Info.plist  → UIBackgroundModes: audio   (keeps sound playing when the app is backgrounded / screen locks)
 *                        → ITSAppUsesNonExemptEncryption = false (skips the export-compliance question)
 *   Android  AndroidManifest.xml → windowSoftInputMode=adjustResize, hardwareAccelerated
 *            adaptive icons     → themed monochrome layer (asset generation does not emit one)
 *
 * Safe to run repeatedly; silently skips a platform that has not been added yet. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const note = m => console.log('  ' + m);

/* ---------------- iOS ---------------- */
const plist = join(root, 'ios/App/App/Info.plist');
if (existsSync(plist)) {
  let x = readFileSync(plist, 'utf8'), changed = false;
  const add = (key, xml) => {
    if (x.includes('<key>' + key + '</key>')) return;
    const i = x.lastIndexOf('</dict>');
    x = x.slice(0, i) + '\t' + xml + '\n' + x.slice(i);
    changed = true; note('iOS: added ' + key);
  };
  add('UIBackgroundModes', '<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>');
  add('ITSAppUsesNonExemptEncryption', '<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>');
  if (changed) writeFileSync(plist, x);
  else note('iOS: Info.plist already configured');
}

/* ---------------- Android ---------------- */
const manifest = join(root, 'android/app/src/main/AndroidManifest.xml');
if (existsSync(manifest)) {
  let x = readFileSync(manifest, 'utf8'), changed = false;
  if (!/android:windowSoftInputMode=/.test(x)) {
    x = x.replace(/<activity\b/, '<activity android:windowSoftInputMode="adjustResize"'); changed = true;
    note('Android: windowSoftInputMode=adjustResize');
  }
  if (!/android:hardwareAccelerated=/.test(x)) {
    x = x.replace(/<application\b/, '<application android:hardwareAccelerated="true"'); changed = true;
    note('Android: hardwareAccelerated');
  }
  if (changed) writeFileSync(manifest, x);
  else note('Android: manifest already configured');
}

for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
  const icon = join(root, 'android/app/src/main/res/mipmap-anydpi-v26', name);
  if (!existsSync(icon)) continue;
  let x = readFileSync(icon, 'utf8');
  if (x.includes('<monochrome ')) continue;
  x = x.replace('</adaptive-icon>', '    <monochrome android:drawable="@drawable/ic_stat_modular" />\n</adaptive-icon>');
  writeFileSync(icon, x);
  note('Android: added themed layer to ' + name);
}
