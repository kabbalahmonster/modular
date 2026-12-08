#!/usr/bin/env python3
"""Core compatibility, persistence, offline-render, and codec smoke tests."""
import json
import math
import pathlib
import sys

from playwright.sync_api import sync_playwright


ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = sys.argv[1] if len(sys.argv) > 1 else (ROOT / 'index.html').as_uri()
LEGACY = json.loads((ROOT / 'tests/fixtures/legacy-v2-patch.json').read_text())


def check(name, condition, detail=''):
    if not condition:
        raise AssertionError(f'{name}: {detail}')
    print(f'PASS  {name}' + (f'   {detail}' if detail else ''))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
    page.goto(URL)
    page.click('[data-p=init]')
    page.wait_for_timeout(800)

    check('all module definitions registered', page.evaluate('Object.keys(DEFS).length') == 20)
    page.evaluate('(patch) => deserialize(patch)', LEGACY)
    page.wait_for_timeout(900)
    loaded = page.evaluate('''() => ({
      types: modules.map(module => module.type),
      modules: modules.length,
      cables: conns.length,
      bpm: transport.bpm,
      master: masterSnapshot()
    })''')
    check('legacy schema-v2 patch loads', loaded['modules'] == 2 and loaded['cables'] == 1, loaded)
    check('legacy module and tempo data preserved', loaded['types'] == ['out', 'scope'] and loaded['bpm'] == 124, loaded)
    check('legacy mastering data preserved', loaded['master']['style'] == 'stream' and loaded['master']['target'] == 'stream')

    share = page.evaluate('''async () => {
      const url = await SHARE.makeUrl();
      const decoded = await SHARE.decode(new URL(url).hash);
      return { prefix: new URL(url).hash.slice(0, 5), mods: decoded.mods.length,
               cables: decoded.cs.length, bpm: decoded.bpm };
    }''')
    check('share URL round-trip', share['prefix'] in ('#p=z.', '#p=j.') and share['mods'] == 2 and share['cables'] == 1, share)

    rendered = page.evaluate('''async () => {
      const result = await renderOffline({ bars: 0.02, tail: 0, stems: false, sampleRate: 8000 });
      const left = result.files[0].L, right = result.files[0].R;
      return { frames: left.length, seconds: result.seconds,
        finite: [...left, ...right].every(Number.isFinite) };
    }''')
    check('offline audio render completes', rendered['frames'] > 0 and rendered['finite'], rendered)

    codecs = page.evaluate('''() => {
      const n = 4096, L = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) L[i] = R[i] = Math.sin(i * 2 * Math.PI * 440 / 44100) * .25;
      const wav = encodeWavFile(L, R, 44100, 16, { title: 'smoke' });
      const flac = encodeFlac([L, R], 44100, 16, { title: 'smoke' });
      const mp3 = createMp3Encoder({ sampleRate: 44100, channels: 2, kbps: 128 }).encode(L, R);
      const ascii = (bytes, start, count) => String.fromCharCode(...bytes.slice(start, start + count));
      return { wav: ascii(wav, 0, 4), flac: ascii(flac, 0, 4),
               mp3Sync: mp3[0] === 255 && (mp3[1] & 224) === 224,
               sizes: [wav.length, flac.length, mp3.length] };
    }''')
    check('WAV encoder emits RIFF', codecs['wav'] == 'RIFF', codecs)
    check('FLAC encoder emits stream marker', codecs['flac'] == 'fLaC', codecs)
    check('MP3 encoder emits MPEG frames', codecs['mp3Sync'], codecs)
    check('no browser errors', not errors, errors)
    browser.close()

print('\nALL PASSED')
