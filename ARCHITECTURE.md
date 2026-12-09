# MODULAR architecture

MODULAR keeps its zero-runtime-dependency and offline-first contract while separating the source by
responsibility. The browser still receives plain CSS and classic JavaScript; there is no framework,
transpiler, package loader, or server API.

## Runtime shape

`index.html` owns the static DOM and loads styles and scripts in an explicit order. The scripts remain
classic scripts because the existing application intentionally shares a global lexical environment and
must continue to work when opened directly with `file://`. `src/scripts/24-mobile.js` is the final
bootstrap boundary and starts the render loop only after every subsystem has initialized.

The build copies this graph into `www/`, injects `modular.config.json`, and expands the service worker's
pre-cache manifest. The build hashes the complete shell into the cache revision so deployments cannot mix
old JavaScript with new CSS. It fails if configuration is invalid or an HTML asset reference is missing.

## Source map

```text
index.html                 DOM shell, runtime config marker, ordered entrypoint
src/
  styles/                  cascade ordered from tokens to mobile overrides
  scripts/
    00-core.js             DOM/math helpers, layout mode, dialogs, native bridge
    01-music-clock.js      note/scales/divisions and transport
    02-audio-engine.js     live/offline engine and embedded AudioWorklets
    03-sample-assets.js    content-addressed IndexedDB audio and portable bundles
    03-09                  parameters, rack/history, routing, navigation, scheduler
    modules/               one instrument/effect family per file
    10-18                  palette, render, persistence, controls, input, song
    19-24                  codecs, mastering, offline render, perf, boot, mobile
scripts/
  build.mjs                deterministic validated build
  serve.mjs                local server for the built output
android/                   Capacitor 9 / API 37 wrapper and native foreground playback service
tests/
  structure.test.mjs       asset graph, JS syntax, DOM identity, load order
  creative-fx.test.mjs     worklet registration, finite DSP, tails, freeze, palette wiring
  grains.test.mjs          local asset, portable bundle and granular DSP contracts
  core_smoke.py            legacy patches, share links, render, WAV/FLAC/MP3
  mobile_smoke.py          touch/desktop interaction and layout regression suite
  android.test.mjs         native SDK, manifest, bridge and adaptive-resource contract
  fixtures/                committed compatibility inputs
www/                       generated output (ignored)
```

## Dependency and compatibility rules

1. Keep script tags ordered. Music/transport loads before the engine because engine construction calls
   `createTransport`; the render loop starts only in the final bootstrap file.
2. Do not rename DOM ids, module type keys, parameter ids, jack ids, or schema fields without an explicit
   migration. Existing patches, share URLs, MIDI maps, and automation lanes depend on them.
3. New modules belong in `src/scripts/modules/` and must be added after their dependencies and to the
   palette ordering. Run `npm test` after changing the asset graph.
4. Runtime code must not require network access. AudioWorklets and codec workers remain embedded sources
   so `file://`, PWA, and Capacitor modes behave alike.
5. Never edit `www/`; it is disposable build output. Change source, then rebuild.

## Verification gates

`npm test` checks the asset graph, syntax of all ordered JavaScript files, unique/required DOM ids, and a
fresh production build. The Playwright suites then exercise source and built output independently. The
legacy schema-v2 fixture is intentionally permanent: future schema work must continue loading it or add a
documented migration/rejection policy.
