# Wrapping MODULAR as a native iOS / Android app

MODULAR builds to a static dependency-free app shell in `www/`, so the native app is that bundle
running inside a system web view. This repo ships a complete Capacitor 9 Android project, the Capacitor
config, production icon/splash resources, build script, and post-processing needed to do that with
**[Capacitor](https://capacitorjs.com)**. The web app already
contains the native glue (share sheet, haptics, audio-session handling, Android back button,
lifecycle) and falls back to normal web APIs when it is **not** inside a wrapper, so the same
`index.html` is simultaneously the website, an installable PWA and the native app.

```
index.html              static DOM shell and ordered source entrypoint
src/styles/             split visual layers
src/scripts/            split application subsystems and module implementations
manifest.webmanifest    PWA manifest            (web install: "Add to Home Screen")
sw.js                   PWA service worker      (offline; never used inside the native wrapper)
icons/                  PWA / favicon icons (any + maskable)
capacitor.config.json   app id, colours, status bar, splash, web view options
modular.config.json     runtime config baked in by the build (share-link base URL)
scripts/build.mjs       validates/copies the app shell → www/ (no bundler; fills MODULAR_CONFIG)
scripts/serve.mjs       static server for testing www/ on http://localhost:8080
android/                committed API 37 project, adaptive assets, foreground playback service
scripts/native-setup.mjs  idempotent Info.plist / AndroidManifest tweaks (audio, keyboard)
package.json            npm scripts + the Capacitor dependencies
```

## 1 · Prerequisites

| | iOS | Android |
|---|---|---|
| OS | macOS | macOS, Windows or Linux |
| IDE | Current Xcode (+ an Apple ID; a paid Developer account to publish) | Android Studio 2026.1.4+, bundled JDK 21 |
| SDK | Current iOS SDK | Android SDK / compile API 37 (minimum Android 8 / API 26) |
| Both | Node.js ≥ 24, npm | |

## 2 · One-time setup

```bash
npm install

# 1. pick your identity (reverse-DNS, cannot be changed after publishing)
#    edit capacitor.config.json:  "appId": "com.yourname.modular",  "appName": "MODULAR"

# 2. (optional) public URL for share links, see § 5
#    edit modular.config.json:    { "shareBase": "https://synth.example.com/" }

# 3. Android is already committed; create iOS only when working on macOS
npm run add:ios          # macOS only

# 4. regenerate Android icon/splash densities after changing assets/logo.svg
npm run assets
```

## 3 · Day-to-day

```bash
npm run ios              # build → cap sync → open Xcode      (then ▶ Run on a device)
npm run android          # build → cap sync → open Android Studio
npm run build:android    # sync → lint → JVM tests → debug APK (CLI; JDK/SDK must be configured)
```

Edit the relevant file under `src/` (or the DOM shell in `index.html`), run `npm run sync` (or
`npm run ios` / `android` again), and re-run from the IDE. There is **no** transpile step: what you
edit is what ships. For quick UI work use a browser with
device emulation (`http://localhost:8080` via `npm run serve`) or append `?ui=touch` to force the
phone layout on a desktop window. For a physical phone on the same Wi-Fi, run `npm run dev` and
open the `mobile` URL printed by the server. Plain LAN HTTP is fine for touch/layout testing but
not for service-worker/PWA-install testing; use HTTPS or Android's `adb reverse` route below for
secure-context features.

**Real device tips**

* iOS: select your team under *Signing & Capabilities*; first run needs *Settings → General → VPN & Device
  Management → trust*. Use *Product → Scheme → Edit → Run → Release* to judge audio performance (Debug builds are slow).
* Android: enable *Developer options → USB debugging*; `adb reverse tcp:8080 tcp:8080` lets the phone see `npm run serve`.
* Inspect the running app: Safari → *Develop → [device]*, or Chrome → `chrome://inspect` (set
  `"webContentsDebuggingEnabled": true` in `capacitor.config.json` for debug builds).

## 4 · What the wrapper adds (and how the app uses it)

| Feature | Web / PWA | Native wrapper | Code |
|---|---|---|---|
| Save audio / patch files | browser download, or share sheet on phones | **Filesystem + Share** plugins → system share sheet ("Save to Files", AirDrop, Drive…) | `NATIVE.saveFile` |
| Share a patch | copy link / Web Share | share sheet with `.modular.json`, or `.modular` when samples are embedded (a link when `shareBase` is set) | `#pshare` handler |
| Haptics | `navigator.vibrate` (Android only) | **Haptics** plugin (taps when patching, snapping, knob end stops) | `NATIVE.haptic` |
| Silent switch / audio session | `navigator.audioSession` (iOS 16.4+) + keep-alive `<audio>` | same, and `UIBackgroundModes: audio` so sound continues with the screen locked | `audioSessionSetup()` |
| Android background playback | browser may suspend the tab | native media-playback foreground service + persistent playback notification while transport runs | `NATIVE.backgroundAudio` |
| Interruptions (call, Siri, other app) | `AudioContext` `statechange` → "tap to resume" banner | same + **App** plugin `appStateChange` resumes on return | `audioStateChanged()`, `NATIVE.onAppState` |
| Android back button | n/a | closes the topmost panel → dismisses selection → minimises the app | `closeTopmost()` |
| Screen stays on while playing | Screen Wake Lock API | same (iOS 16.4+ WKWebView, recent Android WebView) | `wakeLock()` |
| Lock-screen play / pause | Media Session | same | `audioSessionSetup()` |
| Status bar / notch | `viewport-fit=cover` + `env(safe-area-inset-*)` | `contentInset: never` so the app draws edge-to-edge | CSS `--sat/--sab/--sal/--sar` |
| Offline | service worker | files are inside the app | — |

Everything goes through the `NATIVE` object in the script (section 1.7). Plugins are reached with
`Capacitor.registerPlugin('Share')` etc., so **no bundler is needed**; a missing plugin just means
the web fallback is used.

## 5 · Share links in a native app

A share link is the whole rack compressed into `…/index.html#p=…`. Inside the wrapper the page origin
is `capacitor://localhost` (iOS) / `https://localhost` (Android), which is useless to someone else. So:

* With **no** `shareBase`, the *share* button shares an ordinary patch as a `.modular.json` file. If the rack
  contains GRAINS samples it instead creates a portable `.modular` bundle with the audio embedded. The receiver
  imports either format with *More → Library → import…*. Nothing to host.
* With `"shareBase": "https://synth.example.com/"` (any place you host `www/`), it shares a normal **link**.
  Opened on the web it loads the patch; to make it open **the app**, add Universal Links (iOS *Associated
  Domains*) / App Links (Android intent filter) for that domain — the app already handles the resulting
  `appUrlOpen` event and loads the `#p=` payload.

## 6 · Release checklist

**iOS (App Store / TestFlight)** — Xcode: set *Bundle Identifier*, *Version/Build*, Team; icons come from
`npm run assets`; *Product → Archive → Distribute App*. `scripts/native-setup.mjs` already set
`ITSAppUsesNonExemptEncryption = false`. Apple reviews pure web wrappers sceptically (guideline 4.2): the native
share sheet, haptics, full offline use and audio-session integration are exactly the "app-like" behaviour they look for;
mention them in the review notes. Write a short privacy policy ("collects nothing; all data stays on the device").

**Android (Play Store)** — first replace the placeholder `app.modular.synth` application id with the final
reverse-DNS id; this identity cannot be changed after publishing. Android Studio: *Build → Generate Signed Bundle / APK
→ Android App Bundle*; create and **back up** the upload keystore; bump `versionCode` / `versionName` in
`android/app/build.gradle` for every upload. The committed project compiles/targets API 37 and has minSdk 26.

**Both** — test on a low-end phone with your heaviest patch (*More → Engine performance*). If you hear crackles, set
the latency mode to **safe**.

## 7 · Known platform limits

* **Web MIDI does not exist in iOS WKWebView**, and Android's System WebView may not expose it either — the MIDI buttons
  hide themselves when `navigator.requestMIDIAccess` is missing. For USB / BLE MIDI in the native app add a Capacitor MIDI
  plugin and forward its events to `noteInput.midiMsg([status, data1, data2])` — the note hub is transport-agnostic.
* **Background audio** uses iOS audio background mode and a native Android `mediaPlayback` foreground service.
  Android shows an ongoing notification while transport is running. OEM battery savers can still be unusually
  aggressive, so screen-off playback remains part of the physical-device release matrix.
* `CompressionStream` (used for compact share links) needs iOS 16.4+; older systems transparently use the plain-JSON
  link format.
* The app is a heavy real-time DSP workload. Expect fewer simultaneous modules on a phone than on a desktop; the
  visual budget and the LOD (zoomed-out = no drawing) mode already keep the UI cheap.

## 8 · Other ways to ship it

* **Android without a wrapper:** host `www/` over HTTPS and wrap it as a Trusted Web Activity with
  [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) or [PWABuilder](https://www.pwabuilder.com). The manifest,
  maskable icons and service worker are already in place.
* **Cordova / Tauri Mobile / .NET MAUI WebView:** point them at `www/`; replace the Capacitor calls inside
  `NATIVE` (section 1.7 — about 60 lines) with your platform's equivalents for save/share/haptics/lifecycle.

## 9 · Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Silent on iPhone with the ring/silent switch on | Needs the audio session set to *playback*: handled on iOS ≥ 16.4 via `navigator.audioSession` and in older WebKit via the keep-alive `<audio>`; make sure the first tap on the splash screen happens (user gesture). |
| "🔈 Audio paused — tap to resume" | iOS/Android interrupted the audio (call, Siri, another app). Tap it once. |
| Layout under the notch / home bar | Confirm `viewport-fit=cover` (in `<head>`) and `"contentInset": "never"` (capacitor config). |
| `npm run add:ios` fails | Needs macOS + Xcode command-line tools + CocoaPods (`sudo gem install cocoapods` or `brew install cocoapods`). |
| Exported file does nothing on Android | Requires the `Filesystem`/`Share` plugins to be synced: run `npm run sync` after `npm install`. |
| Knob drags scroll the page | Should never happen (`touch-action:none` on the canvas). If you embed the app in another page, keep it full-viewport and don't add scrolling ancestors. |
