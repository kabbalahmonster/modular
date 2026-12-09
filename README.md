# ◆ MODULAR — a serverless web modular synthesizer & mini-DAW

MODULAR is a patchable synthesizer, drum machine, step sequencer, song arranger,
mastering suite and offline renderer. Its dependency-free source is split by subsystem under
`src/`; `index.html` is the static app shell and `npm run build` produces the validated web/native
bundle in `www/`. There are no runtime dependencies, backend services, or network calls.
It is **fully touch-first**: on a phone or tablet it turns into an app (bottom dock, sheets, pinch-zoom
canvas, finger-sized controls, on-screen piano) and it ships ready to be wrapped as a native iOS / Android
app. See [§ 18 Mobile, tablet & native app](#18-mobile-tablet--native-app) and [NATIVE.md](NATIVE.md).

You drag cables from outputs to inputs (or onto knobs, to modulate them), sequence
patterns, arrange them into a song, master it with one click, and export a
release-ready **MP3, WAV or FLAC** that lands exactly on the loudness target. Patches are saved
in the browser, exported as JSON, or **shared as a self-contained URL**: the whole rack
is compressed into the link's `#hash`, so no server is ever involved. GRAINS sample audio stays
local; portable `.modular` bundles embed it when a patch needs to travel between devices.

> **New — mobile:** the whole app works on phones and tablets (portrait and landscape): semantic-zoom
> canvas with *double-tap to zoom into a module*, drag- **or tap-to-patch** cables with snapping, a knob editor
> with per-cable depth sliders, searchable/favoritable module Add sheet, a selected-module connection browser,
> a multi-touch piano, safe-area aware layout, share-sheet export, revisioned offline PWA cache, and a committed
> Capacitor 9 / Android API 37 project. See [§ 18](#18-mobile-tablet--native-app).
>
> **New — GRAINS:** a local-first Sample / Slice / Cloud instrument with drag-and-drop audio,
> touch-editable waveform and loop handles, animated grains, content-addressed IndexedDB storage,
> missing-sample relinking and portable patches with audio embedded.
>
> **Status note:** a code review found 4 critical, 4 high, 10 medium and 12 low
> issues. All 30 are fixed in this revision and were re-verified in headless
> Chromium. See [§ 14 Changelog & known issues](#14-changelog--known-issues).
> **New:** the [FX LAB](#516-fx-lab-modern-bass-music-effects) modules SMASH,
> GROWL, SHIFT, STUTTER and PUMP, plus the **☢ Filth Lab** preset, and a scene-based
> [song arranger](#7-song-arranger-scenes) with **✨ Make song** (one loop → a full
> arrangement), and **[mastering](#16-mastering) + [export](#17-export-mp3-wav-flac)**:
> six one-click mastering styles that you hear live, loudness targets (−14 / −8 / −6
> LUFS), and built-in MP3 / WAV / FLAC encoders.

---

## Table of contents

1. [Quick start](#1-quick-start)
2. [Core concepts](#2-core-concepts)
3. [The interface](#3-the-interface)
4. [Mouse & keyboard reference](#4-mouse--keyboard-reference)
5. [Module reference](#5-module-reference)
6. [The sequencer in depth](#6-the-sequencer-in-depth)
7. [Song arranger: scenes](#7-song-arranger-scenes)
8. [Playing live: QWERTY piano, Web MIDI, MIDI learn](#8-playing-live-qwerty-piano-web-midi-midi-learn)
9. [Saving, library, files & share links](#9-saving-library-files--share-links)
10. [Recording & bouncing audio](#10-recording--bouncing-audio)
11. [Built-in patches](#11-built-in-patches)
12. [Architecture (developer guide)](#12-architecture-developer-guide)
13. [Function reference](#13-function-reference)
14. [Changelog & known issues](#14-changelog--known-issues)
15. [Audio engine: performance & scaling](#15-audio-engine-performance--scaling)
16. [Mastering](#16-mastering)
17. [Export: MP3, WAV, FLAC](#17-export-mp3-wav-flac)
18. [Mobile, tablet & native app](#18-mobile-tablet--native-app)

---

## 1. Quick start

1. Open `index.html` in a modern browser — desktop (Chrome/Edge recommended; Firefox and
   Safari work without Web MIDI) **or phone / tablet** (the touch layout switches on by itself;
   add `?ui=touch` to the URL to preview it on a desktop window, `?ui=desktop` to force the
   desktop layout).
2. Browsers only start audio after a click, so the splash screen asks you to pick a
   starting patch: **Acid Line**, **Drum Machine**, **Ambient Drift**, **☢ Filth Lab** or **Empty Rack**.
   If you opened a share link, an extra **⇩ Open shared patch** button appears.
3. Every patch except *Empty Rack* starts playing after ~350 ms. **Space** toggles play/stop.
4. **M** opens mastering (click a style to hear it), **E** exports an MP3/WAV/FLAC at
   the chosen loudness (§ 16, § 17).

**Hosting:** run `npm run build`, then publish the generated `www/` directory to any
static host (GitHub Pages, S3, Netlify, or a USB stick). `npm run serve` previews that exact build.

**Test on a phone over your local network:** connect the phone and computer to the same Wi-Fi,
run `npm run dev`, then open the printed `mobile` URL (for example
`http://192.168.1.23:8080`) on the phone. The server listens on all network interfaces by default;
use `HOST=127.0.0.1 npm run dev` to keep it local-only, or `PORT=9000 npm run dev` to change the
port. If the phone cannot connect, allow Node/port 8080 through the computer's firewall and make
sure the Wi-Fi does not use client isolation.

Plain LAN HTTP is sufficient for UI, touch and normal audio testing, but browsers do not treat it
as a secure context, so service-worker/PWA-install and some AudioWorklet behavior must be tested
over HTTPS. On Android over USB, `adb reverse tcp:8080 tcp:8080` lets the phone use
`http://localhost:8080`, which browsers do treat as secure.

**`file://` and `http(s)://` both work.** The AudioWorklets (CRUSH DSP and the
recorder tap) load from a Blob URL; where that is refused (Chromium on `file://`) they
fall back to a `data:` URL. Only browsers without AudioWorklet use the
`ScriptProcessorNode` fallback; the start-up toast then reads *"ready · fallback dsp"*
instead of *"ready · worklet dsp online"*.

No AudioContext exists until you click a splash button, so browsers don't log
autoplay warnings.

**Latency mode:** the output buffer defaults to **balanced**. You can switch to
*low* (snappier keyboard, less headroom) or *safe* (big racks, weak machines) in the
**perf** panel. The panel saves your rack and reloads to apply the change. See § 15.

---

## 2. Core concepts

### Modules, jacks, cables

| Thing | Looks like | Meaning |
|---|---|---|
| **Module** | a glass panel with a coloured header | One instrument/effect/utility. Built from `DEFS[type].build()`. |
| **Signal jack** (`sig`) | round plug | Audio or control voltage (CV). Real Web Audio nodes. |
| **Trigger jack** (`trig`) | square plug | Events: *"note on at time t, velocity v, length d, note n"*. JS callbacks scheduled ahead on the audio clock. |
| **Cable** | animated bezier curve in the source module's colour | Always runs from an **output** to either an **input jack** or a **knob**. |

Connection rules (`canConnect`):

* `trig` out → `trig` in only.
* `sig` out → `sig` in **or** any modulatable knob.
* Exact duplicate cables are refused (the existing one is returned).
* An input may receive several cables; they sum (Web Audio semantics).
* Feedback is allowed. A cable that closes an audio loop is automatically routed
  through a one-render-quantum delay (≈ 3 ms), which the Web Audio spec requires for
  cycles. Without it, Firefox/Safari would mute the loop. The inspector marks such
  cables "feedback (+3 ms)".

### Cable depth (attenuverter)

Every signal cable owns a `GainNode`: its **depth**, from −1 to +1. Negative values
invert the signal.
Audio cables default to **1.0**; modulation cables default to **0.5**.
For trigger cables, the depth is a **velocity scale** (0 to 1).

### Signal conventions

* CV is normalised to roughly **−1 … +1**.
* **Pitch CV: 1.0 = +48 semitones (4 octaves)**, i.e. 1/48 per semitone. A SEQ or
  KEYS *Pitch* output patched into an OSC/POLY *Pitch* knob at depth **1.00** tracks
  1:1.
* Exponential destinations (filter cutoff, oscillator pitch, LFO rate, echo tone,
  reverb cut filters…) are modulated through the node's `detune` AudioParam, in
  **cents**. Sweeps therefore sound even across the whole range.
* Reference pitch: an OSC with Oct = 0, Semi = 0 plays **C4 (MIDI 60, 261.6 Hz)**.
  SEQ/KEYS pitch CV is relative to C4.

### Two kinds of modulation

When you drop a cable on a knob:

| Kind | Used when | How it works | Consequence |
|---|---|---|---|
| **Audio-rate** | the parameter declares `mod.targets` (AudioParams) | the cable's gain node feeds the AudioParam directly, scaled by `mod.scale` | sample-accurate; FM/AM at audio rate possible |
| **Control-rate** | no `mod.targets` | every animation frame the source is read through a tiny analyser "tap", `base + depth × cv × scale` is computed in JS and written via `set()` | ~60 Hz update; used for drum engines, sequencer length/swing, reverb size, echo time, etc. |

A modulated knob shows a **yellow ring** (the possible modulation range) and a
**yellow dot** (the live value), and its label turns yellow. The numeric readout shows
the *modulated* value.

### The transport

A single beat-based clock (`createTransport`) drives everything tempo-related:

* Tempo 20–300 BPM; position is shown as `bar.beat.sixteenth` (4/4 assumed).
* Events (`play`, `stop`, `seek`, `loop`, `tempo`) are broadcast to modules through
  `locate()`, `onStop()` and `setT()` hooks.
* Events are scheduled with a **120 ms look-ahead** by a 22 ms timer (the classic "two
  clocks" pattern). Visuals and control-rate modulation run on `requestAnimationFrame`.
* An optional loop region (owned by the Song panel) wraps sample-accurately.

---

## 3. The interface

```text
┌───────────────────────────── toolbar ──────────────────────────────┐
│ ◆ MODULAR │ ▶ ■ bpm 001.1.1 │ ● bars │ ⌨ MIDI learn │ song ⬇export perf │
│ patch [▼] save library share │ ✦master ═══ meter │ ↶ ↷ │   ⤢ clear ?  │
├──────┬─────────────────────────────────────────────────────────────┤
│ pal- │                                                             │
│ ette │                   stage (pan / zoom canvas)                 │
│      │                                                             │
├──────┴─────────────────────────────────────────────────────────────┤
│ inspector bar (context-sensitive)                                  │
└────────────────────────────────────────────────────────────────────┘
```

### Toolbar

| Control | Function |
|---|---|
| **▶ / ❙❙** | Play / pause (resumes from the current position). |
| **■** | Stop and rewind to bar 1. |
| **bpm** | Type a tempo, or drag the field up/down. Undoable (drags coalesce). |
| **001.1.1** | Transport position (bar.beat.sixteenth). |
| **●** (rec) | Real-time recording of the master output to a 16-bit stereo WAV (§ 10). |
| **bars** | 0 = record until you press ● again; N = exactly N bars, starting on the next bar line (§ 10). |
| **⌨** | Toggle the computer-keyboard piano (also **K**). |
| **MIDI** | Request Web MIDI access and listen to all inputs (hot-plug aware). |
| **learn** | MIDI-learn mode: click a control, then move a hardware knob. |
| **song** | Open/close the song arranger (also **S**). |
| **perf** | Engine performance panel (also **P**): measured DSP load, glitches, latency mode, scheduler and UI stats (§ 15). |
| **⬇ export** | Export dialog (also **E**): render → master → encode MP3 / WAV / FLAC, faster than real time, optional stems (§ 17). |
| **patch ▼** | Built-in racks and patches saved in this browser. |
| **save** | Overwrite the current library patch, or *save as…* if there is none (**Ctrl+S**). |
| **library** | Patch library dialog (**L**). |
| **share** | Encode the rack into a URL and copy it to the clipboard. |
| **✦ master** | Mastering panel (also **M**): styles, amount, loudness target, before/after, meters (§ 16). Glows yellow while mastering is on. |
| **monitor slider** | Monitor volume. It sits *after* mastering, so it never changes what gets mastered or exported. |
| **meter** | Peak meter of the mastered output. |
| **↶ ↷** | Undo / redo (tooltips name the action). |
| **⤢** | Fit the whole rack in view (**F**). |
| **clear** | Delete everything and leave an empty rack (OUT + SCOPE). |
| **?** | Help overlay (**H**). |

### Palette (left)

One button per module type, grouped. **Click** adds the module near the centre of
the view; **drag** places it where you release. Hovering shows the module's
description.

| Group | Modules |
|---|---|
| **sound** | OSC, POLY, DRUM, GRAINS, KEYS |
| **control** | SEQ, ENV, LFO |
| **fx** | FILTER, GROWL, CRUSH, SMASH, SHIFT, STUTTER, PUMP, SWARM, SPACE, RESONATE, GLACIER, ECHO, REVERB |
| **mix** | VCA, MIXER, SCOPE, OUT |

### Module header buttons

| Button | Action |
|---|---|
| 🎲 | Randomise every knob and select on the module, except those flagged `nornd` (e.g. Oct/Semi/Voices/Steps). Toggles are never randomised. One undo step. |
| ⧉ | Duplicate the module, or the whole selection if this module is part of it. **Shift+click** also clones the cables that cross the selection boundary. |
| ▾ / ▸ | Collapse/expand. Collapsed modules skip drawing, and their cables anchor on the header edge. |
| ✕ | Delete the module (or the selection it belongs to). |

### Inspector bar (bottom)

The bar is context-sensitive:

* **Cable selected:** shows *source → destination* and the depth controls. Signal
  cables get a −1…+1 **depth** slider plus **invert** and **1:1** buttons; trigger
  cables get a 0…1 **velocity scale** slider. **unplug ✕** removes the cable.
* **Several modules selected:** a count, plus *duplicate + cables* and *delete*.
* **One module selected:** its title, description and number of ins/outs/params.
* **Nothing selected:** hints, plus module/cable counts and the sample rate.

### Overlays

Splash, Help, Patch Library and Export dialogs; the song, mastering and perf panels
slide in from the side. Toast messages appear bottom-centre.

---

## 4. Mouse & keyboard reference

### Mouse

| Target | Gesture | Effect |
|---|---|---|
| Output jack | drag | Start a cable; compatible targets pulse. Drop on an input jack or (for `sig`) a knob. |
| Input jack | drag | Pick up the newest cable on it and re-route it (drop on empty space = unplug). |
| Any jack | right-click | Unplug everything on that jack. |
| Cable | click | Select it and edit its depth in the inspector. |
| Cable | right-click | Cut it. |
| Knob | drag up/down | Change the value (**Shift** = fine ×¼; you can press or release Shift mid-drag without a jump). One undo step per drag. |
| Knob | wheel | Change the value (**Shift** = fine). Consecutive ticks merge into one undo step. |
| Knob | double-click | Reset to default. |
| Knob | **Alt**+drag | Trim the depth of the *newest* modulation cable on it. |
| Knob | right-click | Remove the newest modulation cable on it. |
| Module header | click / drag | Select / move (moving a selected module moves the whole selection). |
| Module header | **Shift/Ctrl/⌘**+click | Toggle the module in the selection. |
| Empty canvas | drag | Pan. Also deselects. |
| Empty canvas | **Shift**+drag | Marquee selection (adds to the current selection). |
| Canvas | wheel | Zoom around the cursor (0.28×–2.2×). |
| Palette icon | click / drag | Add a module. |

### Keyboard

| Key | Action |
|---|---|
| **Space** | Play / pause |
| **Ctrl/⌘+Z**, **Ctrl/⌘+Shift+Z**, **Ctrl/⌘+Y** | Undo, redo, redo |
| **Ctrl/⌘+A** | Select all modules |
| **Ctrl/⌘+C / X / V** | Copy / cut / paste the selection (system clipboard, so it works across tabs; paste lands at the mouse pointer; repeated pastes cascade by 24 px) |
| **Ctrl/⌘+D** | Duplicate the selection (internal cables included) |
| **Ctrl/⌘+Shift+D** | Duplicate, also cloning cables that enter/leave the selection |
| **Ctrl/⌘+S** | Save (see toolbar **save**) |
| **Delete / Backspace** | Delete the selected cable, or else the selected modules |
| **F** | Fit view |
| **H** | Toggle help |
| **L** | Open library |
| **S** | Toggle song arranger |
| **P** | Toggle the engine performance panel |
| **M** | Toggle the mastering panel |
| **E** | Open the export dialog |
| **K** | Enable the QWERTY piano |
| **Esc** | Close library/help/export dialogs and the song/mastering panels, disable piano & MIDI learn, leave a text field, deselect (works even while typing) |

Keys are ignored while the focus is in a text field, during an offline render, and
while a dialog (splash, help, library, export) is open; **Esc** always works.

**QWERTY piano** (when ⌨ is on): `A W S E D F T G Y H U J K O L P ; '` play
chromatically from C upward (the A key plays the base note, C4 by default).
**Z / X** shift the base octave down/up (C1…C7). While the piano is on, those letters
no longer trigger their shortcuts; use **Esc** to leave.

---

## 5. Module reference

Legend for the parameter tables:

* **Curve** is the knob's travel mapping (`lin`, `exp`, `pow2`, `pow3`).
* **Mod** says whether a cable can be dropped on the knob. `audio` = sample-accurate
  AudioParam modulation; `ctrl` = control-rate (~60 Hz); `–` = not modulatable.
* **Scale** is how many units one full CV (1.0 at depth 1.0) moves the parameter. For
  `cents` destinations the unit is cents.

### 5.1 OSC — multi-wave oscillator (`osc`)

A free-running oscillator with linear FM input, sub-oscillator, pulse-width shaping,
two noise colours, four additive wavetables and slow analogue-style drift.

* **Inputs:** `FM` (sig). Any signal patched here is multiplied by **FM Amt** (in Hz)
  and added to the oscillator frequency: linear, through-zero-capable FM. Patch
  another OSC here for classic FM tones. For vibrato or exponential FM, patch onto the
  **Pitch** knob instead.
* **Outputs:** `Out` (sig)

Signal flow: `FM in → FM Amt → osc.frequency`; `osc → (wave crossfade) ┬ sub ┬ white
┬ pink → Level → Out`. *Pulse* is a sawtooth plus a DC offset pushed through a hard
`tanh` shaper, so moving the offset (PW) moves the duty cycle.

> Older versions had a non-functional `Trig` input here. Patches that used it load
> without that cable.

| Knob | Range | Default | Curve | Mod | Scale | Notes |
|---|---|---|---|---|---|---|
| Oct | −4…+4 | 0 | lin, step 1 | ctrl | 4 | Octave of the base pitch. Not randomised. |
| Semi | −12…+12 | 0 | lin, step 1 | ctrl | 12 | Semitone offset. Not randomised. |
| Pitch | −1200…+1200 ¢ | 0 | lin | audio → `detune` | 4800 ¢ | **Main pitch-CV destination.** Also drives the sub. |
| PW | −0.92…+0.92 | 0 | lin | audio | 0.9 | Pulse width; only audible with *pulse*. |
| Sub | 0…1 | 0 | pow2 | audio | 1 | Square sub-oscillator level. |
| SubOct | 1…2 | 1 | lin, step 1 | – | – | Sub sits 1 or 2 octaves down. |
| FM Amt | 0…4000 Hz | 0 | pow3 | audio | 2000 | Depth of the `FM` input, in Hz of deviation per unit of signal. |
| Drift | 0…1 | 0.08 | lin | – | – | Random detune (up to ±34 ¢), re-targeted every scheduler tick. |
| Level | 0…1.2 | 0.5 | pow2 | audio | 1 | Output level. |

**Wave:** `sine, triangle, saw, square, pulse, organ, glass, vocal, digi, white, pink`.
`organ/glass/vocal/digi` are `PeriodicWave`s defined in `initTables()`. `white/pink`
are looping 3-second noise buffers: uniform white noise, and pink noise from Paul
Kellet's filter. Both are normalised to a 0.95 peak.

Visual: a zero-crossing-triggered mini scope.

### 5.1.1 GRAINS — local granular sampler (`grains`)

A local-first audio source with three playback modes: **Sample** plays from Position to the loop end,
**Slice** creates a window whose length follows Size, and **Cloud** schedules overlapping grains.
Samples never leave the device: the original file is keyed by its SHA-256 hash in IndexedDB and the
patch stores only a small asset reference.

* **Input:** `Gate` (trig, velocity and duration aware)
* **Output:** `Out` (stereo signal)
* **Load sample:** file picker or drag an audio file directly onto the waveform (50 MB / 5 minute cap).
* **Waveform:** tap/drag to move Position; drag the bright start/end handles to edit the active region;
  keyboard focus supports Left/Right for accessible position changes.
* **Portable patch:** exports the current rack as `.modular`, embedding every referenced sample.

| Control | Range | Default | Meaning |
|---|---|---|---|
| Mode | sample, slice, cloud | cloud | Playback engine. |
| Loop | off/on | off | Loop Sample mode inside Start…End. |
| Position | 0…100% | 0 | Read or grain origin; audio-rate modulatable. |
| Size | 10 ms…1 s | 120 ms | Slice/grain length. |
| Density | 1…40/s | 12/s | Cloud grain rate. |
| Spray | 0…100% | 8% | Random position spread around Position. |
| Pitch | ±24 st | 0 | Playback/grain transposition. |
| Jitter | 0…100% | 8% | Timing and pitch instability. |
| Reverse | 0…100% | 0 | Probability that a voice runs backward. |
| Spread | 0…100% | 70% | Random stereo placement. |
| Start / End | 0…100% | 0 / 100% | Active sample region. |
| Level | 0…1.5 | 0.8 | Stereo output gain. |

If the referenced hash is absent, the module remains in the rack, shows **sample missing**, and offers
relinking instead of silently substituting another file. Offline bounce and DSP measurement wait for
local samples to decode before rendering.

### 5.2 POLY — 8-voice polyphonic synth (`poly`)

Two oscillators per voice → low-pass filter → amp. One ADSR shapes both the amp and
the filter (via the filter's `detune`).

* **Inputs:** `Notes` (trig, note-aware: each event carries a MIDI note; `dur = null` means "held until release").
* **Outputs:** `Out` (sig)

| Knob | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Wave (select) | saw, square, triangle, sine, organ, glass, vocal, digi | saw | – | Both oscillators. |
| Cutoff | 20 Hz…19 kHz (exp) | 1800 | audio → all voices' filter `detune`, 4800 ¢ | |
| Reso | 0.1…20 | 1 | audio, 8 | |
| EnvAmt | −4800…+4800 ¢ | 2400 | – | Filter envelope depth, scaled by velocity. |
| KeyTrk | 0…1 | 0.4 | – | Cutoff follows the note (1 = 100 %). |
| Attack / Decay / Sustain / Release | 1 ms…6 s / 5 ms…6 s / 0…1 / 5 ms…8 s | 0.01 / 0.3 / 0.6 / 0.35 | – | Read at note-on time. |
| Pitch | ±1200 ¢ | 0 | audio → all 16 oscillator `detune`s, 4800 ¢ | Pitch-CV destination. |
| Detune | 0…100 ¢ | 7 | audio, 50 | Osc 2 offset. |
| Osc2 | 0…1 | 0.5 | audio, 0.5 | Osc 2 level. |
| Level | 0…1.4 | 0.8 | audio, 1 | |
| Voices | 1…8 | 8 | – | Active voice count. Lowering it releases held voices above the limit. |
| Glide | 0…0.5 s | 0 | – | Portamento, **only when Voices = 1**. |
| VelSens | 0…1 | 0.6 | – | Velocity sensitivity (amp and filter envelope). |

**CPU:** silent voices are *parked*, i.e. disconnected from the output, so an idle
POLY costs almost nothing; each sounding voice costs roughly one OSC + FILTER (§ 15).

**Voice allocation:** a free voice is taken first (the one whose release ended
earliest). Otherwise a voice is stolen: releasing voices before held ones, then the
oldest. A stolen voice fades out in about 12 ms before restarting. Timed notes (from
SEQ) release themselves; held notes (from KEYS) wait for a matching note-off.

**play chord** pad: plays Cmaj7 (C4-E4-G4-B4) for 0.9 s. The visual shows one bar per
voice with its current note name.

### 5.3 KEYS — keyboard / MIDI input (`keys`)

Turns the on-screen keyboard, the QWERTY piano and Web MIDI into patchable signals.

* **Outputs:**
  * `Gate` (trig) — mono, legato-aware: held while *any* key is down.
  * `Notes` (trig) — every note-on/off with its note number. Patch this into POLY.
  * `Pitch` (sig) — `(note − 60) / 48`. Last-note priority; falls back to the previous key on release.
  * `Vel` (sig) — the last velocity (0…1).

| Control | Range | Default | Notes |
|---|---|---|---|
| Ch (select) | all, 1…16 | all | MIDI channel filter. |
| Listen (toggle) | – | on | Whether QWERTY/MIDI notes reach this module. |
| Legato (toggle) | – | off | Overlapping notes only change pitch; no re-gate. |
| Oct | −3…+3 | 0 | Transposes all incoming notes. |
| Glide | 0…0.5 s | 0 | Portamento on the Pitch CV. |

The on-screen keyboard covers C4–B5 and supports glissando (drag across keys).

### 5.4 DRUM — synthesized percussion voice (`drum`)

Each hit builds fresh oscillators/noise sources from the knob values *at trigger time*.
Drum knobs are control-rate, so modulation affects the next hit.

* **Inputs:** `Trig` (trig, velocity-sensitive up to 1.3)
* **Outputs:** `Out` (sig)

| Control | Range | Default | Mod | Meaning (per engine) |
|---|---|---|---|---|
| Engine | kick, snare, hat, clap, tom, rim, cowbell, zap | kick | – | Synthesis recipe. |
| Tune | ±24 st | 0 | ctrl | Pitch of tonal parts. |
| Decay | 0…1 | 0.4 | ctrl | Length. |
| Snap | 0…1 | 0.4 | ctrl | Attack click / pitch-sweep amount / band-pass Q. |
| Tone | 0…1 | 0.5 | ctrl | Brightness; sine↔triangle (kick), sine↔saw (zap). |
| Noise | 0…1 | 0.3 | ctrl | Amount of the noise component. |
| Drive | 1…12 | 1 | ctrl | Pre-gain into a `tanh` shaper. |
| Level | 0…1.5 | 0.85 | audio | Output level. |

Engine recipes:

* **kick:** a sine/triangle sweep from up to 8× the base frequency down to 48 Hz × tune, plus a high-passed noise click.
* **snare:** two triangle tones plus band-passed noise.
* **hat:** six detuned squares (808-style ratios) plus high-passed noise.
* **clap:** three 11 ms noise bursts plus a tail.
* **tom:** a sine sweep plus noise.
* **rim:** two short squares plus noise.
* **cowbell:** two squares at a 1:1.48 ratio.
* **zap:** a long downward sweep.

The **trigger** pad fires a manual hit.

### 5.5 FILTER — multimode 12/24 dB filter with drive (`filter`)

`in → drive (tanh) → biquad → [biquad] → wet/dry → out`

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Type | lowpass, highpass, bandpass, notch, allpass, peaking, lowshelf, highshelf | lowpass | – | |
| 24dB (toggle) | – | off | – | Cascades a second biquad (Q × 0.7). |
| Cutoff | 20 Hz…19 kHz (exp) | 1400 | audio → `detune`, 4800 ¢ | |
| Reso | 0.1…22 | 2 | audio, 10 | |
| Drive | 0.3…14 (exp) | 1 | audio → pre-gain, 6 | Post-gain compensates by `1/drive^0.6` (not modulated). |
| Shelf | ±24 dB | 0 | audio, 18 | Only audible for peaking/shelf types. |
| Mix | 0…1 | 1 | audio (wet only), 1 | Dry/wet. |
| Out | 0…2 | 1 | audio, 1 | Output level. |

Visual: the live spectrum behind the computed magnitude response (squared in 24 dB
mode), with a dashed marker at the modulated cutoff.

### 5.6 CRUSH — bit crusher / decimator / wavefolder (`crush`)

Per sample: `tanh` saturation → sine wavefolder → additive noise ("grit") → bit
quantisation → sample-and-hold decimation → dry/wet. Runs in an AudioWorklet (a-rate
params) or a ScriptProcessor fallback (control-rate params).

| Knob | Range | Default | Mod (worklet) | Scale |
|---|---|---|---|---|
| Bits | 1…16 (continuous) | 8 | audio | 7 |
| Rate | 1…90 (hold factor, exp) | 1 | audio | 30 |
| Drive | 0.3…16 (exp) | 1 | audio | 6 |
| Fold | 0…1 | 0 | audio | 0.5 |
| Grit | 0…1 | 0 | audio | 0.5 |
| Mix | 0…1 | 1 | audio | 0.5 |

Visual: the static transfer curve (a staircase) overlaid with the live output
waveform.

### 5.7 ECHO — ping-pong delay (`echo`)

Two 4-second delay lines with cross-feedback through HP → LP filters and a soft
saturator, panned hard L/R. An internal LFO ("wobble") modulates both delay times for
tape flutter/chorus.

The saturator is unity gain for normal levels and limits the loop to about ±1.5. With
**Fb** above 1.0 the echo therefore self-oscillates at a bounded level, like a tape
echo driven into runaway.

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Sync | free, 16/1 … 1/32 (incl. triplets) | 1/8 | – | Tempo-synced delay time. Capped at 3.9 s. |
| Time | 5 ms…2 s (exp) | 0.3 s | ctrl, 0.5 | Only used when Sync = free. |
| R ratio | 0.25…2 | 1 | ctrl, 0.75 | Right delay = left × ratio. |
| Fb | 0…1.15 | 0.45 | audio, 0.5 | Feedback. Above 1.0 = bounded self-oscillation. 🎲 only picks 0…0.85. |
| Tone | 300 Hz…18 kHz | 5200 | audio → `detune`, 3600 ¢ | Feedback low-pass. |
| HP | 20 Hz…2 kHz | 120 | audio → `detune`, 2400 ¢ | Feedback high-pass. |
| Wobble | 0…1 | 0 | audio, 0.01 | Flutter depth (up to 4 ms). |
| W.Rate | 0.05…8 Hz | 0.4 | audio, 4 | Flutter rate. |
| Mix | 0…1 | 0.35 | audio (wet), 0.5 | Dry is reduced to `1 − 0.35·mix`. |
| Freeze (toggle) | – | off | – | Closes the input and sets feedback to 1.0: an infinite loop. While frozen, turning Fb has no effect until you unfreeze. |

### 5.8 REVERB — generated convolution reverb (`rev`)

A `ConvolverNode` whose stereo impulse response is synthesised in JS: filtered noise,
a power-law decay and sparse early reflections, normalised.

Changes to Size, Decay, Damp and Diffuse (including modulation) rebuild the IR. The
rebuild is **throttled** to at most one per 140 ms and skipped when the change is
inaudibly small. Modulating these knobs therefore gives stepped, grainy changes to the
room (each rebuild also re-rolls the noise), not smooth sweeps. For smooth motion,
modulate PreDly, LowCut, HiCut or Mix.

| Knob | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Size | 0.15…8 s | 2.2 | ctrl (stepped) | IR length. |
| Decay | 0…1 | 0.4 | ctrl (stepped) | Decay curve exponent. |
| Damp | 0…1 | 0.45 | ctrl (stepped) | High-frequency damping over time. |
| Diffuse | 0…1 | 0.3 | ctrl (stepped) | Early-reflection strength. |
| PreDly | 0…0.25 s | 0.015 | audio, 0.1 | |
| LowCut | 20 Hz…1.2 kHz | 120 | audio → `detune`, 2400 ¢ | Pre-convolution HP. |
| HiCut | 800 Hz…19 kHz | 9000 | audio → `detune`, 3600 ¢ | Pre-convolution LP. |
| Mix | 0…1 | 0.3 | audio, 0.5 | Wet = 1.3·mix; dry = 1 − 0.5·mix. |

Visual: the IR envelope.

### 5.9 ENV — DAHDSR envelope (`env`)

A `ConstantSourceNode` automated through Delay → Attack → Hold → Decay → Sustain →
Release, then multiplied by **Depth** and offset by **Bias**. The output is an
ordinary signal, so it can modulate knobs or be listened to as audio. It is always
tapped, so its live level is available.

* **Inputs:** `Trig` (trig). A timed event (`dur` given, e.g. SEQ) releases after `dur`. A held event (`dur = null`, from KEYS, MIDI or the piano) sustains until the note-off.
* **Outputs:** `Env` (sig)

| Control | Range | Default | Mod |
|---|---|---|---|
| Delay | 0…2 s | 0 | ctrl |
| Attack | 1 ms…8 s | 10 ms | ctrl |
| Hold | 0…2 s | 0 | ctrl |
| Decay | 2 ms…8 s | 0.25 s | ctrl |
| Sustain | 0…1 | 0.5 | ctrl |
| Release | 2 ms…12 s | 0.4 s | ctrl |
| Depth | −1…+1 | 1 | audio |
| Bias | −1…+1 | 0 | audio |
| Curve (select) | exp, lin | exp | – |
| Loop (toggle) | – | off | – |
| Vel | 0…1 | 0.3 | ctrl |

* Stage times are read at trigger time (modulation included).
* Every trigger restarts from 0.
* **Vel** sets velocity sensitivity: `peak = 1 − vel + vel × velocity`.
* **Loop** re-fires the envelope free-running with period `dly+a+hold+d+r`. Every
  cycle plays the full shape, including the release.
* The **gate** pad behaves like a held key: press = attack, release = release.

### 5.10 LFO — low-frequency oscillator / random source (`lfo`)

* **Inputs:** `Retrig` (trig). Restarts the periodic oscillator's phase. Random modes ignore it.
* **Outputs:** `LFO` (sig), always tapped.

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Wave | sine, triangle, saw, square, s&h, random, drift | sine | – | First four use an `OscillatorNode`. `s&h` = stepped random values; `random` = linear ramps between them; `drift` = smooth exponential glide. |
| Sync | free, 16/1 … 1/32 | free | – | Rate from the tempo (cycle = division length). Synced LFOs follow BPM changes and are **phase-locked to the transport**: on play/seek/loop the oscillator restarts at the phase the song position implies, so a 1/1 LFO always begins its cycle on the downbeat. |
| Rate | 0.002…200 Hz (exp) | 2 Hz | audio → `detune`, 4800 ¢ (periodic waves); ctrl (random waves) | Displayed as a period in seconds below 1 Hz. Audio-rate up to 200 Hz. |
| Depth | −1…+1 | 1 | audio | |
| Bias | −1…+1 | 0 | audio | |
| Smooth | 0…1 | 0 | ctrl | Low-pass on the output: off at 0, then 40 Hz → 0.4 Hz cutoff; turns s&h into glides. |

### 5.11 SEQ — step sequencer (`seq`)

See [§ 6](#6-the-sequencer-in-depth).

* **Inputs:** `Reset` (trig)
* **Outputs:** `Gate` (trig, carries the note number), `Pitch` (sig, semitones/48), `Vel` (sig)

### 5.12 VCA — amplifier + panner (`vca`)

| Knob | Range | Default | Mod |
|---|---|---|---|
| Gain | 0…1.4 (pow2) | **0** | audio |
| Pan | −1…+1 | 0 | audio |

Gain defaults to **0**: patch an envelope into the Gain knob to open it.

### 5.13 MIXER — 4-channel mixer (`mix`)

* **Inputs:** `In1`…`In4`
* **Outputs:** `Out`

| Knob | Range | Default | Mod |
|---|---|---|---|
| Lvl1 … Lvl4 | 0…1.5 | 0.8 / 0.6 / 0.6 / 0.6 | audio |
| Pan1 … Pan4 | −1…+1 | 0 | audio |
| Master | 0…1.5 | 0.9 | audio |

Visual: per-channel peak bars.

### 5.14 SCOPE — oscilloscope / spectrum / XY (`scope`)

* **Inputs:** `In A` (stereo, split L/R), `In B` (Y axis in XY mode)
* **Outputs:** `Thru` (passes In A unchanged)

| Control | Range | Default | Notes |
|---|---|---|---|
| Mode | scope, spectrum, xy, stack | scope | *stack* = scope on top, spectrum below. |
| Size | S, M, L | M | 130 / 210 / 300 px tall. |
| Freeze | toggle | off | Stops redrawing. |
| Time | 0.3…90 ms | 12 | Window width. |
| Gain | 0.1…10 | 1 | Display gain. |
| Trig | −1…+1 | 0 | Rising-edge trigger level. |
| Persist | 0…0.97 | 0.55 | Phosphor trail (partial clear of an offscreen canvas). |

The right channel is drawn (pink) only when it differs from the left. The spectrum is
log-ish with 120 bars and peak hold. XY uses In A left as X and In B (or In A right)
as Y.

### 5.15 OUT — output to the speakers (`out`)

Every audible patch needs at least one OUT. Chain:
`In → Level → Pan → [per-module limiter] → master bus`.

| Control | Range | Default | Mod |
|---|---|---|---|
| Level | 0…1.5 | 0.8 | audio |
| Pan | −1…+1 | 0 | audio |
| Limiter | toggle | on | – (compressor −6 dB/14:1, then a brick-wall soft clipper at ±0.99) |

`Thru` outputs the post-pan, **pre-limiter** signal (handy for a SCOPE). The visual is
a peak meter with a clip flag.

**Master bus** (global): `bus → mastering chain (§ 16: EQ, glue compressor, density,
saturation, width, true-peak limiter) → safety soft-clip → analyser/meter → monitor
volume → speakers`.

The live chain always ends in a true-peak limiter and a safety soft clipper
(`mkSoftClip(ac, '2x', .97, .999)`), so the live output and real-time recordings
cannot clip, even with mastering switched off. Exports don't use either: they are
limited offline by the exact true-peak limiter (§ 17). The OUT compressors add about
6 ms of lookahead latency; the master limiter adds 5 ms.

---

### 5.16 FX LAB: modern bass-music effects

Five effects for aggressive, modern sound design: SMASH, GROWL, SHIFT, STUTTER and
PUMP.

* **DSP:** the first four run in AudioWorklets; PUMP is pure native automation. If a
  browser has no AudioWorklet, the worklet modules become a clean bypass and say so
  in their display.
* **Inputs and outputs:** all are stereo, and every knob with a worklet parameter
  behind it is **audio-rate modulatable**.
* **Try them:** the **☢ Filth Lab** preset on the splash screen (§ 11) uses all five.

#### SMASH: 3-band upward + downward compressor (`smash`)

"OTT-style" multiband compression: loud parts are squashed and quiet detail is lifted,
per band, so everything gets dense and in-your-face.

* **Bands:** Linkwitz-Riley crossovers at 120 Hz and 2.5 kHz, phase-compensated, so at
  Depth 0 the bands sum *exactly* flat (measured 0.00 dB).
* **Per band:** a linked-stereo envelope follower, a downward ratio up to 66:1 above
  its threshold, and an upward ratio up to 4:1 below its lower threshold. Upward gain
  fades out towards −80 dB, so silence and hiss aren't pumped up.
* **Auto make-up:** a band at −12 dBFS leaves at −12 dBFS, so SMASH densifies
  instead of just turning loud material down. Measured: a quiet tone is lifted
  +12 dB, a near-full-scale tone trimmed −5 dB.

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Depth | 0…1 | 0.6 | audio | Amount of compression (both directions). |
| Time | 0…1 | 0.5 | audio | Scales attack/release ×0.1…×10. Base times: low 12/180 ms, mid 8/120 ms, high 4/90 ms. |
| Up | 0…1 | 0.5 | audio | Upward ratio 1…4:1. |
| Down | 0…1 | 0.7 | audio | Downward ratio 1…66:1. |
| Low / Mid / High | ±24 dB | 0 | audio | Band output trims. |
| Out | −24…+12 dB | 0 | audio | Output gain. |

**Display:** one column per band showing:

* the input level;
* the downward (red) and upward (cyan) thresholds, as dotted lines;
* the live gain as an arrow and block (red = squash, cyan = lift) with its dB value.

An output meter sits on the right.

#### GROWL: talking formant filter (`growl`)

Drive → three formant resonators morphing through the vowels **U · O · A · E · I** →
grit. This is the dubstep "yoi" machine: patch an LFO (or an envelope, or audio) into
**Morph**.

* The resonators are zero-delay-feedback state-variable bandpasses. Coefficients
  follow the a-rate Morph every 16 samples, and are skipped when nothing moved.
* Vowel levels were **calibrated by measurement**: loudness is constant across the
  whole morph (RMS 0.26 at every vowel for a reference saw), while brightness rises
  from U to E/I (spectral centroid 540 → 1150 Hz).

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Morph | 0…1 | 0.5 | audio (a-rate) | U → O → A → E → I. The readout shows the nearest vowel. |
| Formant | ±24 st | 0 | audio | Shifts all formants: a bigger or smaller "mouth". |
| Reso | 0.3…6 | 1.5 | audio | Formant sharpness. |
| Drive | 1…40 | 4 | audio | Pre-filter saturation. |
| Grit | 0…1 | 0.3 | audio | Post-filter waveshaping. |
| Mix | 0…1 | 1 | audio | Dry/wet. |
| **U O A E I** buttons | – | – | – | Jump Morph to a vowel (undoable). The button nearest the *live* vowel lights up. |

**Display:** animated **neon lips** shaping each vowel: round pucker for U/O, open
jaw and tongue for A, teeth and a wide smile for E/I. The jaw opens further with the
output level. Beside them are the live formant response curve and a vowel strip.

#### SHIFT: frequency shifter with feedback spirals (`shift`)

A Bode frequency shifter. Unlike a pitch shifter, it moves every partial by the same
number of Hz, which makes it inharmonic and metallic.

* **Hilbert transform:** two allpass chains, about 90° apart across the audio band.
* **Feedback delay:** saturated, so it can't run away. Each pass through the loop
  shifts the sound again, producing endless rising or falling "barber-pole" spirals
  and laser zaps.

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Mode | up, down, wide, ring | up | – | *wide* = left shifts up, right shifts down (huge stereo). *ring* = ring modulation. |
| Sync | free, 1/4 … 1/32 | 1/16 | – | Feedback delay locked to tempo. |
| Shift | ±2500 Hz (cubic) | +67 Hz | audio (a-rate) | Cubic mapping gives fine control near 0 (slow phasing) and zaps at the extremes. |
| Feedback | 0…0.97 | 0.5 | audio | Spiral length. 🎲 stays ≤ 0.8. |
| Time | 1…1000 ms | 90 | ctrl | Delay time when Sync = free. |
| Mix | 0…1 | 0.7 | audio | Dry/wet. |

**Display:**

* **Phasor:** a rotating phasor with a comet tail. Speed is log-scaled to the shift
  and direction follows its sign. Each feedback pass adds an inner spiral ring.
* **Barber pole:** scrolls in the shift direction, pulses in ring mode, and shows the
  shift in Hz.

#### STUTTER: beat repeat · reverse · roll · pitch dive · tape stop (`stutter`)

The input is recorded continuously. When engaged, STUTTER captures a tempo-synced
slice **starting at that moment**. The first pass is the live signal, and each
following pass repeats the slice.

* **Engaging:** the gate is an AudioParam scheduled sample-accurately against the
  audio clock. That means it also works in **bounces** and is cancelled cleanly by
  Stop.
* **Click-free:** 3 ms crossfades on engage/release and ~1.5 ms windows at slice
  boundaries.

| Control | Range | Default | Mod | Notes |
|---|---|---|---|---|
| Slice | 1/2 … 1/32 (incl. triplets) | 1/16 | – | Slice length, follows tempo. |
| Mode | repeat, reverse, roll, pitch, tape stop | repeat | – | See below. |
| Pitch | ±12 st | 0 | audio | Transposes the repeats. In *pitch* mode it is applied *per repeat* (cumulative dive/rise). |
| Decay | 0…1 | 0 | audio | Each repeat quieter. |
| Chance | 0…1 | 0 | ctrl | **Auto-glitch:** on every beat, with this probability, stutter for *Span*. |
| Span | 1/16 … 1 bar | 1/8 | ctrl | Length of auto stutters. |
| Mix | 0…1 | 1 | audio | Wet level while engaged. |

Modes:

* **repeat:** classic beat repeat.
* **reverse:** repeats play backwards.
* **roll:** the slice halves every two repeats, down to 12 ms: the build-up snare-roll
  effect.
* **pitch:** each repeat is transposed further by *Pitch*.
* **tape stop:** playback speed slows to a halt over one slice length.

Ways to engage:

* **HOLD TO STUTTER pad:** press and hold, live.
* **Gate input:** a SEQ gate gives rhythmic stutters; KEYS gives them while a key is
  held.
* **Chance:** auto-glitch, described in the table above.

Verified: repeats are sample-identical to the captured slice (correlation 1.000),
reverse is an exact mirror, and the bypass is bit-exact.

**Display:**

* a tempo-synced **slice grid**: one cell per slice in a bar, with the transport
  position and the captured slice lit;
* a scrolling level history;
* while engaged: repeat blocks with a playhead (shrinking for *roll*) and a mode banner
  such as `REPEAT ×4`, `ROLL 1/64` or `PITCH −6st`;
* in *tape stop*, a slowing tape reel.

#### PUMP: drawable sidechain / volume shaper (`pump`)

A tempo-synced volume curve (the "LFO Tool / Kickstart" workflow) that you **draw**.

* **Native automation:** PUMP is built from native Web Audio automation (one ramp per
  curve point on a GainNode), so it costs almost nothing and renders identically in
  bounces.
* **Env output:** the same curve is available at **Env** as a *duck amount*
  (0…Depth), so one kick can sidechain a filter, a reverb send or anything else.

| Control | Range | Default | Notes |
|---|---|---|---|
| Rate | 2/1 … 1/16, triplets | 1/4 | Cycle length. |
| Shape | duck, smooth, hard, gate, saw, swell, custom | duck | Preset curves. Drawing switches to *custom*. |
| Depth | 0…1 | 0.85 | How far the curve pulls the level down (control-rate modulatable). |
| Offset | 0…1 | 0 | Phase shift of the curve within the cycle. |
| Shape thumbnails | – | – | Click a mini-preview to pick a preset (undoable). |

Modes:

* **Sync (default):** the curve runs on the transport grid and is phase-locked to the
  bar. On Stop it returns smoothly to unity gain.
* **Trig:** when anything is patched into **Trig** (typically the kick's SEQ Gate),
  each event restarts the curve, so the pump follows the actual kick pattern, even a
  syncopated one.

Drawing:

* Click or drag on the curve to draw it (32 points).
* **Shift+drag** draws a straight line from where you pressed.
* Each stroke is one undo step.
* The curve is saved with patches and included in share links (32 characters).

**Display:**

* the curve with a glow and gradient fill;
* a dashed ghost of the gain actually applied at the current Depth;
* a live playhead dot;
* the mode, rate and shape.

---

### 5.17 Creative FX: motion, space, resonance and spectral capture

Four stereo AudioWorklet effects extend the rack beyond the FX LAB's aggressive
bass-processing palette. Every continuous control is cable-modulatable, every effect
has a constant-power dry/wet mix, and a missing AudioWorklet produces an explicit
clean bypass rather than broken audio.

#### SWARM (`swarm`)

A single modulation module with **dimension**, **chorus**, **flanger** and **phaser**
modes. Rate, Depth, bipolar Feedback, stereo Width and Mix are audio-rate parameters.
Its display uses five live stereo motion trails, so speed, depth and input dynamics
remain readable even on a phone.

#### SPACE (`space`)

An eight-line feedback-delay-network reverb. Size, Decay, damping, diffusion, delay
line motion, stereo width and Mix change smoothly without rebuilding an impulse
response. **Freeze** closes the input and raises the recirculation to a bounded
infinite tail; use the toggle, the large capture pad, or a trigger cable. The
constellation display expands with Size, rotates with Motion and glows with live tail
energy.

#### RESONATE (`resonate`)

Eight fractional comb resonators tuned from the **Tune** knob. Pitch CV tracks at the
project convention of 1.0 = 48 semitones. Voicings are **fifths**, **minor**,
**major**, and intentionally inharmonic **metal**; Spread moves continuously from a
unison body to the selected voicing. Decay, damping, feedback, stereo spread and Mix
shape the bank. Eight animated strings show the bank's live spectral energy.

#### GLACIER (`glacier`)

A 256-sample, 50%-overlapped short-time Fourier processor. **Freeze** captures the live
spectrum; Smear averages neighbouring bins, Shift remaps it by ±24 semitones, Drift
moves phase, and Tilt weights lows or highs. The dry path is delayed to align with
the spectral path. Freeze is playable from a toggle, a large touch pad, or a trigger
cable. Its ice-field visual holds the captured spectrum instead of pretending frozen
audio is still live.

---

## 6. The sequencer in depth

### Step model

Each pattern has 32 steps:
`{ on, note 0…24, vel 0…1, gate 0.03…1, prob 0…1, ratch 1…4, slide 0|1 }`.
Each SEQ holds **8 patterns (A–H)**.

### Lanes and editing

Pick a lane (**ON / PITCH / VEL / GATE / PROB / RATCH / SLIDE**), then click or drag
across the grid:

| Lane | Vertical position sets | Notes |
|---|---|---|
| on | – | The first click toggles the step; dragging turns steps on. |
| pitch | note 0…24 (two octaves above the root, before scale quantisation) | Also turns the step on. |
| vel | velocity | Also turns the step on. |
| gate | gate length as a fraction of the step | Also turns the step on. |
| prob | trigger probability | Also turns the step on. |
| ratch | 1–4 repeats inside the step | Also turns the step on. |
| slide | on (upper half) / off | Glides pitch CV *into* this step. |

**Shift+drag** turns steps off in any lane. Each drag is one undo step.

Grid display: bar height = pitch, brightness = velocity, yellow marker = the active
lane's value, dots = ratchets, underline = slide. The red column is the playhead; a
red outline marks the step-record cursor.

### Controls

| Control | Range | Default | Mod | Meaning |
|---|---|---|---|---|
| Div | 16/1 … 1/32 | 1/16 | – | Step length. |
| Dir | fwd, rev, pingpong, random, brownian | fwd | – | Play order. Brownian moves ±1–2 steps. |
| Scale | Chromatic, Major, Minor, Dorian, Phrygian, Lydian, Mixolyd, HarmMin, PentMin, PentMaj, Blues, Whole | PentMin | – | Notes snap to the nearest degree. |
| Root | C…B | C | – | Scale root (also transposes). |
| Steps | 1…32 | 16 | ctrl | Pattern length. |
| Swing | 0…0.7 | 0 | ctrl | Even steps of the *beat grid* are lengthened by (1+sw), odd ones shortened by (1−sw). Because it follows the grid (not the pattern index), the feel stays put with odd lengths and non-forward directions. |
| Oct | −3…+3 | 0 | ctrl | Octave transpose. |
| Transp | ±12 st | 0 | ctrl | Semitone transpose (applied after the scale). |
| Human | 0…1 | 0 | ctrl | Random velocity reduction (up to 50 %) and −6…+12 ms timing jitter. |
| Glide | 5 ms…0.4 s | 0.06 | ctrl | Slide time. |
| Gate× | 0.1…2 | 1 | ctrl | Global gate-length multiplier. |

### Outputs per fired step

1. `n = quantise(note + root) + transpose + 12·oct`
2. **Pitch** CV = `n / 48`: a step, or an exponential glide if *slide* is set.
3. **Vel** CV = `velocity` (after humanise).
4. **Gate** fires `ratch` times across the step. Each sub-gate's length is
   `gate × Gate× × stepLength / ratch`, clamped to 10 ms–4 s, and it carries
   MIDI note `60 + n` (so a SEQ can drive POLY directly).

### Pattern tools

| Button | Action |
|---|---|
| rnd | Random notes, about 72 % of steps on, random velocities (over the current length). |
| euc | Euclidean-style fill with a random density of 25–60 %. |
| clr | Reset the pattern to defaults (a four-on-the-floor of `on` steps). |
| ◀ ▶ | Rotate the pattern left/right. |
| inv | Invert pitches (`24 − note`). |
| copy / paste | Pattern clipboard shared by all SEQs. |
| ● rec | Arm recording (see below). |

### Patterns A–H

* Click a letter **while playing** to *queue* the switch. It happens when the pattern
  restarts, and the letter blinks while queued.
* **Shift+click** switches immediately. When stopped, or in song mode, the switch is
  always immediate.
* Letters with an underline contain non-default data.

### Recording

With **● rec** armed, notes from the **QWERTY piano, Web MIDI or a KEYS module's
on-screen keyboard** are written into the current pattern:

* **Stopped = step record.** Each note fills the next step and advances the cursor.
* **Playing = live record.** The note snaps to the nearest step (a note played more
  than half a step late, in forward mode, goes to the next step).

Notes played on a KEYS module's *on-screen* keyboard are recorded too. Incoming notes
are converted back to scale degrees relative to Root/Transp/Oct and folded into the
0…24 range.

### Transport locking

When playback starts, seeks or loops, a forward-playing SEQ derives its step from the
transport's beat position, so several SEQs always stay in phase. The **Reset** input
jumps back to step 0.

---

## 7. Song arranger: scenes

Open the arranger with **song** or **S**. It turns a loop into a full track, with
sections, parts entering and leaving, sweeps, fills and an ending. There are no
per-bar clips to paint.

### The idea in one minute

* **A song is a row of scenes.** A scene is a section ("Intro", "Build", "Drop"…) with
  a length in bars.
* **Each scene says which parts play.** In the matrix (one row per SEQ, one column per
  scene), a cell is either *on* (with a pattern letter A–H) or *off* (silent).
* **Each scene remembers knob settings.** Select a scene and turn any knob on the rack
  (with **● capture** on). The scene remembers the value and an *automation lane*
  appears. Scenes without their own value simply keep the previous one.
* **Sweep or cut.** A scene with **↗ sweep** glides every automated knob from the
  previous scene's value to its own, across its whole length (builds, fades).
  Otherwise values change at the scene's first beat.
* **Fills** at the end of a scene:
  * **▸▸ roll:** the snare/clap lane plays a roll (8ths → 16ths → 32nds) in the last
    bar.
  * **‖ gap:** one beat of silence before the next scene, the breath before a drop.
  * **≋ stutter:** every STUTTER module engages for the last beat or two.

### ✨ Make song: one loop → a whole track

Press **✨ make song** (in the empty arranger, or in its header). It reads your rack
and writes a complete, editable arrangement in one undoable step.

* **Track roles** are read from the cables, so nothing needs tagging:
  * a SEQ gating a DRUM is *kick*, *snare* (snare/clap), *hat* or *perc*;
  * a SEQ gating a POLY is *chords*;
  * a SEQ feeding a low OSC is *bass*, otherwise *lead*.
* **Structure:**

  | Style | Sections |
  |---|---|
  | *club* | Intro → Build (sweep, roll, gap) → Drop → Break → Build 2 (no kick; roll, gap, stutter) → **Drop 2** (with variation patterns) → Outro (fade) |
  | *flow* | Intro → Main → Break → Main 2 (variations) → Outro; no fills, gentle sweeps |

  Length: *short* ≈ 36 bars, *medium* ≈ 72, *long* ≈ 120.
* **Variations:** Drop 2 gets new patterns written into free pattern slots.
  * Hats get busier with ratchets.
  * Snares get ghost notes.
  * The kick gets a pickup.
  * Bass and leads get octave jumps, neighbour notes and slides.
* **Automation** is written for whatever the rack has:
  * FILTER cutoffs, plus POLY cutoff, GROWL vowel and SMASH density as "brightness":
    darker intro and break, sweeping up through the builds;
  * REVERB/ECHO/SHIFT mix: wider and wetter in the break;
  * STUTTER chance: glitches only in the drops;
  * OUT levels: softer intro and break, fade-out in the outro.
* **Adapts to sparse racks:** if there's no melodic part, the bass carries the break
  and enters in the build, while the intro is drums only.
* **🎲** makes another variation of the same song; style and length change the
  structure.

### The panel

| Area | What you can do |
|---|---|
| **Header** | ▶ from start · **song mode** (scenes control the rack; off = plain loop) · **⟲ loop** (whole song) · ✨ make song + style + length + 🎲 · **+ scene** (copies the selected scene) · **● capture** · length and duration · zoom |
| **Scene inspector** | Appears for the selected scene: name · type (Intro, Verse, Build, Drop, Break, Outro; sets the colour) · bars − / + (Shift = halve/double) · ↗ sweep · ▸▸ roll · ‖ gap · ≋ stutter · **⟳ loop scene** (loop just this section while you work on it; the loop follows your selection) · ✦ vary (fresh pattern variations for this scene) · duplicate · delete |
| **Ruler** | Click to jump there. |
| **Scenes strip** | **Click** = select and jump. **Drag** = reorder (a white marker shows where it will land). **Drag the right edge** = length. **Double-click** = rename. The playing scene glows along its bottom edge. |
| **Pattern rows** | One per SEQ, coloured by role, with its role icon. **Click a cell** = part on/off in that scene. **Drag across cells** = paint on/off. **Click the letter chip** = next pattern (Shift = previous); the SEQ shows that pattern so you can edit it. Each cell shows a **miniature of the pattern**. Dashed cells = "not controlled" (the SEQ plays its own selected pattern). |
| **Automation lanes** | One per automated knob. A solid line is a value set in that scene; a dashed line is held from before; a slope means sweep. **Drag** in a scene to set its value. **Double-click** = back to "hold". **✕** removes the lane. The label shows the value in the selected scene. |

Playback and rendering:

* Pattern changes happen at the exact step. Knob automation is applied ~20 ms ahead
  of the audio clock.
* Live playback and **bounce** produce the same song. Bounce defaults to the full song
  length with a 4 s tail, so reverbs and echoes ring out.
* Song mode without loop stops at the end.
* The toolbar position readout shows the current scene (`017.1.1 · Drop`).
* While you hold an automated knob during playback, automation yields to you (and
  records your move if capture is on).

Everything is undoable:

* Make song: one step.
* Each capture gesture: one step.
* Each drag, paint or click: one step.

Songs are saved with patches and included in share links (a 72-bar song adds about
1 KB). Arrangements from the old per-bar clip arranger load as scenes automatically:
every clip boundary starts a new scene.

---

## 8. Playing live: QWERTY piano, Web MIDI, MIDI learn

All note input goes through one hub (`noteInput`). Notes reach every **KEYS** module
that has **Listen** on and a matching **Ch**. They are also written into every SEQ with
**● rec** armed.

* **QWERTY piano:** see [§ 4](#4-mouse--keyboard-reference). Key-up always releases
  the note that key started, even if you changed octave in between. Losing window
  focus releases all notes (panic).
* **Web MIDI:** press **MIDI** (Chrome/Edge; Firefox with permission). All inputs are
  bound, including devices plugged in later. The app handles note-on, note-off
  (including note-on with velocity 0), CC, and CC 120/123 (all sound/notes off → panic).
* **MIDI learn:** press **learn**, click a knob/select/toggle (it blinks), then move a
  hardware control. Knobs map CC 0–127 across their travel (honouring the curve);
  toggles switch at 64; selects divide the range evenly among their options.
  Right-click a control in learn mode to clear its mapping. Mappings are saved with
  the patch (`mc` field) and survive copy/paste.

---

## 9. Saving, library, files & share links

### Library (browser storage)

Patches are stored in `localStorage["mod_patches"]` as `{ name: patch }`. Open the
library with **library** or **L**:

* **Built-in:** load a factory rack.
* **Saved in this browser:** search, then per row: load (or click the name),
  ⤓ overwrite with the current rack, ✎ rename, ⧉ duplicate, ↧ export as `.json` or
  a portable `.modular` bundle when the patch uses samples,
  ✕ delete.
* **＋ save current as…**, **↥ import…** (one or many `.json` / `.modular` files, single patches
  or bundles), **↧ export all** (`modular-library.json`, or a portable `.modular` library when
  samples are present), **↺ restore last
  session**, **clear library**.

**Autosave:** every 20 s the working rack is written to `localStorage["mod_session"]`.
Restore it from the library dialog.

### Local samples and portable patches

GRAINS originals live in the `modular-samples` IndexedDB database, addressed by SHA-256. Identical
files are stored once; patch JSON and autosaves contain `{hash, name, type, size, duration, channels,
sampleRate}` rather than base64 audio. The app requests persistent browser storage when a sample is
imported, but users should still export important work because browsers ultimately control local quotas.

A `.modular` file is a store-only ZIP containing `patch.json` plus `assets/<sha256>.<ext>`. Import
validates paths, file counts, size limits and each asset's hash before storing anything. Normal share
links cannot embed audio: the Share button warns and creates a reference-only link, while **portable
patch** is the lossless way to send a sampled rack to another browser or phone. No cloud account,
upload, or network request is involved.

### Patch file format (schema v2)

```jsonc
{
  "v": 2, "kind": "patch", "bpm": 124, "name": "my patch", "date": 1700000000000,
  "mods": [
    { "id": "m3", "t": "osc", "n": "OSC 1", "x": 560, "y": 40, "c": 0,
      "p": { "wave": "saw", "lvl": 0.55 },          // every parameter's base value
      "s": null,                                     // def.save() state (SEQ patterns…)
      "mc": { "lvl": [null, 74] } }                  // MIDI-learn: [channel|null, cc]
  ],
  "cs": [ { "f": ["m1","pitch"], "t": ["m3","#fine"], "a": 1 } ],   // '#param' = modulation
  "song": { "on": true, "loop": false, "bars": 8, "scenes": [ … ], "lanes": [ … ] },
  "master": { "on": true, "style": "club", "amount": 0.7, "target": "stream",
              "ceiling": -1, "width": null, "mono": null }       // § 16; null = style default
}
```

* v1 files (no `n`/`kind`) are migrated automatically.
* Unknown module types are skipped.
* Parameter values are validated: selects must match an option, and numbers must be
  finite and are clamped.
* `master` is validated by `masterRestore()`: unknown styles/targets fall back to the
  defaults, `amount` is clamped to 0…1, `width` to 0.5…1.6, and `ceiling` must be −1 or
  −0.3. Files without `master` load with the defaults (Streaming style, −14 LUFS).

### Share links

**share** encodes the whole rack into the URL fragment and copies it:

```text
https://your.host/index.html#p=z.<base64url(deflate-raw(JSON))>
                              #p=j.<base64url(JSON)>      (browsers without CompressionStream)
```

The packed JSON is compact:

```text
{ v, b: bpm,
  m: [ [type, x, y, collapsed, {paramId: value  (non-defaults only, 4 sig. digits)}, state] … ],
  c: [ [fromIdx, fromJack, toIdx, jack | '#param', depth] … ],
  sg: { …compact song: scenes, lanes… },
  ms: { on, style, amount, target, ceiling, width, mono } }      // mastering settings
```

SEQ patterns use a columnar codec: `on`/`slide` as 32-bit masks, notes as a base-36
string, and other lanes only when they differ from the defaults.

* Because the fragment never reaches a server, the patch is never uploaded anywhere.
* On first load, a link adds **⇩ Open shared patch** to the splash. Pasting a link
  into an already-open tab loads it immediately as an undoable step.
* Links are treated as hostile input:
  * safety limits of 2 MB decompressed, 200 modules and 2000 cables;
  * unknown module types (including prototype names like `constructor`) are skipped;
  * values are validated;
  * a load that fails part-way is rolled back, so your current rack is never lost.
* Links longer than 8000 characters trigger a warning, because some apps truncate them.
* In the console, `await SHARE.report()` shows what each part of the patch costs in bytes.

### Clipboard fragments

Copy/cut puts a JSON **fragment** (the same schema, `kind: "fragment"`, with internal
cables only) on the system clipboard, so you can paste between tabs or save snippets
in a text file.

---

## 10. Recording & bouncing audio

### ● Real-time recorder

* Taps the **mastered** output (what you hear, before the monitor volume) and writes a
  16-bit stereo WAV named `modular-<timestamp>.wav`. It is a live capture of the
  preview chain; for release files use **⬇ export**, which masters to the exact target.
* **bars = 0:** records from the click until you press ● again.
* **bars = N:** records **exactly N bars**, starting on the **next bar line**:
  * If the transport is stopped, ● starts it, and the take begins with the transport.
  * The end is defined in beats, so tempo changes during the take are honoured.
  * Stopping the transport early ends the take there.
  * A toast says which bar the take starts on.
* Capture runs on the audio thread in the `rec-tap` AudioWorklet, so UI activity
  can't cause dropouts. Every block is time-stamped and the file is cropped
  sample-exactly (e.g. 2 bars at 120 BPM = 4.000 s). Browsers without AudioWorklet
  use a ScriptProcessor fallback with the same cropping.

### Export (offline render)

**⬇ export** (or **E**) renders the song offline, masters it to a loudness target
and encodes MP3, WAV or FLAC in one click. The full description (dialog, formats,
pipeline, validation) is in [§ 17](#17-export-mp3-wav-flac); the render stage works
like this:

1. The live rack is serialised.
2. A hidden copy is built on an `OfflineAudioContext` (`withHeadlessRack`), so the
   visible rack is never touched.
3. The live context is suspended (and the transport stopped).
4. The offline context is suspended every 2048 frames (≈ 43 ms), so control-rate
   modulation, song automation, fills and the event scheduler run exactly as they
   would live (the scheduling window is widened by one step so no event is missed).

Further details:

* If song mode is on, the arrangement is used; looping is disabled offline.
* The render starts at exactly t = 0: there is no 80 ms live lead-in, so the first
  downbeat lands at the start of the file (after the compressors' few-ms lookahead).
* The render goes through the mastering chain's tone and dynamics stages, but **not**
  through the live limiter, the safety clipper or the monitor volume. The raw render
  is 32-bit float and may exceed 0 dBFS; the master stage then sets the exact loudness
  and true peak.
* Renders are limited to **10 minutes**. If the requested length is longer, the
  dialog and a toast say so ("capped at 10 min").
* Stems are taken from each OUT module *after* its Level/Pan, but *before* its limiter
  and the master bus. They are exported **unmastered** as 24-bit WAVs in a ZIP
  (built-in store-only writer), for mixing elsewhere; they will not sum exactly to the
  master.

---

## 11. Built-in patches

| Name | Contents |
|---|---|
| **init / Empty Rack** | OUT → SCOPE. |
| **acid** (128 BPM) | SEQ (PentMin, swing, slides, a ratchet) → OSC saw + sub → FILTER 24 dB (resonant; modulated by ENV + a slow LFO) → CRUSH → VCA (opened by the ENV, whose velocity sensitivity carries the accents, so it closes fully between notes) → ECHO 1/8T → OUT → SCOPE. |
| **drums** (122 BPM) | Three SEQ→DRUM lanes (kick, snare, hat; velocity → level) → MIXER → REVERB → OUT → SCOPE in *stack* mode. |
| **ambient** (68 BPM) | Slow Lydian SEQ with slides → two OSCs (glass + organ, detuned; random LFO drift) → FILTER (LFO + ENV) → VCA (long ENV) → ECHO → REVERB → OUT → SCOPE in XY mode. |
| **filth / ☢ Filth Lab** (140 BPM, half-time) | FX LAB showcase. Bass: SEQ (Minor, 1/8, slides) → OSC saw + sub → **GROWL** (Morph driven by a 1/8 triangle LFO) → VCA (ENV) → **SMASH** → **SHIFT** *wide* → **STUTTER** (auto *roll*, Chance 18%) → **PUMP** (retriggered by the kick gate) → OUT → SCOPE. Drums: kick / snare-on-3 / 16th-hat lanes → MIXER → second OUT. Levels balanced by measurement (bass and drum stems within 1.5 dB RMS). |

Built-ins are written as code (`P_init`, `P_acid`, `P_drums`, `P_ambient`) rather
than JSON.

---

## 12. Architecture (developer guide)

### File layout

See [ARCHITECTURE.md](ARCHITECTURE.md) for the complete dependency/order contract.

- `index.html` — static DOM shell and ordered classic-script entrypoint. Classic scripts deliberately
  preserve direct `file://` operation and the shared global environment used by patches and tests.
- `src/styles/` — 11 cascade layers: tokens, shell, toolbar, palette, stage, modules, controls,
  inspector, overlays, workspaces, and mobile.
- `src/scripts/` — core systems in execution order; module implementations live independently in
  `src/scripts/modules/`.
- `scripts/build.mjs` — validates config and every referenced asset, injects runtime config, builds
  `www/`, and generates the complete PWA pre-cache list.
- `tests/` — structural/syntax checks, a legacy schema-v2 fixture, core browser regression tests,
  and real-touch mobile smoke tests.

The JavaScript subsystems are:

| § | Section | Responsibility |
|---|---|---|
| 1 | Tiny helpers | `h`, `$`, `clamp`, `lerp`, `rnd`, `toast`; global context-menu suppression |
| 2 | Audio engine core | `createEngine` (detached or attached; master chain, noise, wavetables, worklets), `ENGINE` singleton, `startAudio`, worklet source |
| 3 | Music theory & clock | `NOTE`, `mtof`, `noteName`, `SCALES`, `quantN`, `DIVS`, `createTransport`, `fmtPos` |
| 4 | Parameter system | value↔knob mapping, formatting, class `P`, widget factories |
| 5 | Patch state & view | registries (`modules`, `conns`, `liveParams`, `tapped`), transport↔module wiring, rack context, pan/zoom, **undo/redo history** |
| 6 | Module factory | `addModule`, `removeModule`, selection, group drag |
| 7 | Jacks, cables & routing | taps, connect/disconnect, cable SVG, cable drag, trigger protocol |
| 8 | Inspector bar | `showInsp` |
| 9 | Stage navigation, clipboard, duplicate | pan, marquee, zoom, fit, copy/cut/paste, duplicate |
| 10 | Scheduler | `readTaps`, `pumpControl`, `pumpSched`; 10.1 live scheduler: Worker clock, adaptive look-ahead, late accounting |
| 11 | Module definitions | `DEFS.osc … DEFS.keys`; 11.4b FX LAB (`fxNode`, `fxKnob`, `FXV`, `DEFS.smash/growl/shift/stutter/pump`); 11.4c Creative FX (`DEFS.swarm/space/resonate/glacier`) |
| 12 | Palette | grouped buttons from `PALETTE` (`ORDER` = flat list) |
| 13 | Render loop | rAF: control-rate mods, visible-module drawing, cables, meter, song panel |
| 14 | Presets & serialisation | fragments, schema/migrations, import/export, built-in racks |
| 15 | Patch library / 15.5 Share links | localStorage UI, autosave, `SHARE` codec |
| 16 | Recorder | real-time WAV capture |
| 17 | Toolbar & keyboard | global buttons, shortcuts |
| 19 | Note input hub | QWERTY, Web MIDI, MIDI learn |
| 20 | Song | model + arranger panel |
| 21 | Offline render | headless rack, `renderOffline`, WAV/ZIP encoders, export dialog |
| 22 | Engine performance | `measureDsp`, perf panel, `window.MODULAR.perf` |
| 23 | Mastering | `MASTER_STYLES`, `MASTER_TARGETS`, `MASTER`, `createMasterChain`, `masterAutoGain`, `masterUI`, snapshot/restore |
| 24 | Codecs & loudness | MP3 encoder, FLAC encoder, WAV writer, BS.1770 loudness, true peak, offline limiter, `normalizeLoudness`, `codecPool` (Web Workers), `EXPORT_FORMATS` |
| 18 | Boot | splash → `ENGINE.init` → load patch |

### Engine

`createEngine(ac)` wraps an `AudioContext` *or* an `OfflineAudioContext`. Pass `null`
to create it detached: the transport exists immediately, and `attach(ac)` later builds
the master chain. The live app does exactly that. `ENGINE = createEngine(null)` at
load, and `startAudio()` (called synchronously from the splash click in `boot()`)
creates the AudioContext inside the user gesture. Offline renders pass their context
directly. The engine exposes:

* `ac` (null until attached), `attach(ac)`, `now()` (0 while detached)
* `setAP(param, value, tc)`: a click-free `setTargetAtTime`.
* `cah(param, t)`: cancel-and-hold.
* `bus` (modules connect here), `master` (the mastering chain, § 16), `masterAna`
  (analyser after mastering), `masterGain` (monitor volume, last in the chain)
* `offline`: true for `OfflineAudioContext` engines (no live limiter/clipper, no meters)
* `noise {white, pink}`, `waves` (PeriodicWaves), `hasWorklet`
* `transport`
* `init({workletSrc})`: async; creates the noise buffers and wavetables, and registers
  the worklets (`crusher`, `rec-tap`, the FX LAB and Creative FX processors, and `master-limiter`) from a
  Blob URL, falling back to a `data:` URL; then `master.upgrade()` inserts the worklet
  stages (density, limiter) into the mastering chain.

App-shell code (toolbar, recorder, scheduler) uses the thin wrappers `now()`,
`setAP()`, `transport` and the `AC` variable (null before `startAudio()`).

Modules **must** take everything from `m.ctx` (the engine they were built on) rather
than from globals. This is what lets the same `build()` run on the offline engine.

### Module contract

`addModule(type, x, y, id?)` creates the frame and calls `DEFS[type].build(m)`.

The module object `m` provides:

* **Identity and geometry:** `id, type, def, ctx, x, y, w, hh`
* **DOM:** `el, head, body, inCol, center, outCol, ctrls`
* **Parameters:** `params` (by id), `plist` (in order)
* **Jacks and nodes:** `ins, outs, nodes`
* **Free-form state:** `state`

Helpers on `m`:

* `m.param(def)`, `m.knobs([defs], host?)`
* `m.addIn(def)`, `m.addOut(def)`: `{id, label, kind:'sig'|'trig', node?, onTrig?, onRel?}`
* `m.viz(height)` → a HiDPI 2D context (`ctx.canvas.W/H` in CSS pixels), registered in
  `m.vizList` so it is re-rasterised when `devicePixelRatio` changes
* `m.label(text)`, `m.node(audioNode)` (registers the node for teardown),
  `m.setCollapsed(flag)`

Optional hooks a module sets:

| Hook | Called | Purpose |
|---|---|---|
| `m.draw(t)` | each frame, only if visible and not collapsed | visuals |
| `m.sched(now, ahead)` | every 22 ms (live) or every 1024 frames (offline) | schedule events in `[now, ahead]` |
| `m.locate(beat, time)` | transport play/seek/loop | phase-lock |
| `m.reset(time)` | legacy fallback for `locate` | |
| `m.onStop(rewind)` | transport stop | (no module implements it yet) |
| `m.setT()` | tempo change | recompute tempo-synced times (ECHO, LFO) |
| `m.free()` | `removeModule` | per-instance teardown (LFO oscillator, KEYS held notes, REVERB timer) |
| `m.cancelAfter(t)` | transport stop / seek | withdraw anything already scheduled after `t` (DRUM hits, ENV triggers, POLY notes, SEQ CV). **Required** for any module that schedules ahead, so the look-ahead can never leak sound past Stop. |
| `m.onDpr(ratio)` | `devicePixelRatio` changed | resize extra canvases not created with `m.viz` (SCOPE's trail buffer) |
| `m.trigNow(t, vel, dur)` | – | manual trigger convenience |

Optional `def` hooks:

| Hook | Purpose |
|---|---|
| `save(m)` / `load(m, s)` | persistent state (patch files, clipboard) |
| `snap(m)` | undo-relevant subset of the state (falls back to `save`) |
| `pack(m)` / `unpack(p)` | compact share-link codec |
| `free(m)` | per-*type* teardown. Never assign `m.def.free` from inside `build()`: `def` is shared by every instance. Use `m.free` instead. |

### Parameter definitions

```js
{ k: 'knob'|'select'|'toggle', id, label,
  min, max, def, step?, curve: 'lin'|'exp'|'pow2'|'pow3', unit?, fmt?,
  opts?,                    // selects
  onMod?: () => {},         // called when mod cables are added/removed (e.g. gate a branch)
  cents?: true,             // modulation is exponential (base · 2^(cv·scale/1200))
  nornd?: true,             // excluded from 🎲
  rnd?: [lo, hi],           // safe range for 🎲, in parameter units (e.g. echo feedback)
  mod?: { targets?: [AudioParam…], scale },   // omit = not modulatable
  modMap?: (base, sum) => value,             // custom modulation mapper
  set: v => { … } }         // push the value into the audio graph
```

### Trigger / note protocol

* `onTrig(t, vel, dur, note)`: `t` is audio time; `vel` is already scaled by cable
  depth; `dur` is in seconds, or `null` for "held until release"; `note` is a MIDI
  note number, or `undefined`.
* `onRel(t, note)` ends a held note.
* Sources: SEQ Gate (timed); KEYS Gate/Notes (held).
* Receivers: ENV (hold/release), POLY (voice allocation), DRUM (ignores note and
  duration), LFO Retrig, SEQ Reset.
* Helpers: `fireTrig(jack, …)` and `fireRel(jack, …)` walk `jack.conns`. An exception
  in one receiver is logged and skipped, so it can never stall the sender (e.g. freeze
  a sequencer).

### Undo/redo

`history` holds command objects `{label, undo(), redo(), key?, merge?}`:

* Maximum depth 300. Commands with the same `key` merge within 600 ms (wheel, slider
  and BPM drags).
* `begin/end/run` group commands into one composite step; `mute` suppresses recording.
* `replace(label, fn)` snapshots the whole rack before and after, and is used for
  loading patches.
* Commands refer to modules **by id** (never by object), because undo re-creates
  modules with the same ids. Ids are never reused (`idc` only grows).

Recorders: `recAddModule`, `recRemoveModule`, `recCable`, `recAmount`, `recParam`,
`recMove`, `recCollapse`, `stateEditor(m).commit()`, `userTempo`, `songCommit`.

### Rendering and timing

* **Audio events and control-rate modulation:** `schedTick()` runs every 20 ms on a
  **Worker clock**, which isn't throttled like page timers in background tabs; a
  page `setInterval` is the fallback. Each tick it runs `pumpControl()` (read taps,
  apply control-rate params, skipping unchanged values) and calls
  `m.sched(t, t + SCHED.look)` on every module, and it handles seamless loop wrapping
  (`loopCrossing`/`wrapLoop`).
  * `SCHED.look` is **adaptive**: 100–350 ms, following measured tick jitter.
  * Late windows are counted.
  * Stop and seek call `m.cancelAfter()`.
* **Visuals:** the `requestAnimationFrame` loop (capped at ~66 fps) is purely
  visual:
  * It draws on-screen modules round-robin within a **6 ms budget**
    (`UI.budget`), re-lays cables when `wiresDirty`, and updates the meter, position
    readout, song panel and perf panel.
  * It never does audio work, so it can be throttled or budgeted freely.

See § 15 for the reasoning and measurements.

### Adding a module

1. Copy an entry in § 11 (e.g. `DEFS.vca`). Give it a unique key, `name`, `glyph`,
   `color`, `w` and `desc`.
2. In `build(m)`, destructure what you need from `m.ctx`. Create nodes via
   `m.node(...)`, register jacks with `m.addIn`/`m.addOut` and parameters with
   `m.knobs`/`m.param`, and optionally set `m.draw`, `m.sched`, `m.locate` and
   `m.setT`.
3. If it has non-parameter state, add `save`/`load` (and `pack`/`unpack` for compact
   share links).
4. Add the key to `ORDER` (§ 12) so it appears in the palette.
5. Never put patch/file data into markup: use `ht()` (text) or `esc()`; `h()`'s third
   argument is parsed as HTML.

---

## 13. Function reference

Line numbers are approximate (they refer to the current `index.html`).

### § 1 Helpers

| Function | Description |
|---|---|
| `h(tag, cls, html)` | Create an element; `html` is assigned via **innerHTML**. Only for markup written in this file. |
| `ht(tag, cls, text)` | Create an element with plain **text** content (safe for names from files/links). |
| `esc(v)` | HTML-escape a value for template strings. |
| `$(sel)` | `document.querySelector`. |
| `clamp(v, a, b)`, `lerp(a, b, t)` | Maths. |
| `rnd(max=1, min=0)` | Random float in [min, max). Note the reversed argument order. |
| `toast(text)` | Transient status message (plain text). |

### § 2 Engine

| Function | Description |
|---|---|
| `createEngine(ac)` | Build an engine around a (possibly offline) context: master chain, `setAP`, `cah`, transport and async `init`. |
| `mkSoftClip(ac, oversample = '2x', K = .8, CEIL = .99)` | Brick-wall soft clipper (`{input, output}`): linear below `K`, `tanh` knee up to `CEIL`. Used in each OUT limiter (defaults) and as the live master safety clip (`.97`, `.999`). |
| `engine.attach(ac)` | Bind a context and build the master section: `bus → createMasterChain → [live: safety clip] → masterAna → masterGain → destination` (idempotent). |
| `engine.init({workletSrc})` | Resume the context; create noise buffers and wavetables; register the worklets (Blob URL, then `data:` URL). |
| `startAudio()` | Create the live AudioContext on the first user gesture, attach it, apply the master slider. |
| `mkNoise(ac, pink)` | Create a 3 s mono noise buffer: white (uniform) or pink (Paul Kellet filter), normalised to a 0.95 peak. |
| `mkWave(ac, table, name, harmonics)` | Build a `PeriodicWave` from a cosine harmonic list. |
| `initTables(ac, table)` | Define the `organ`, `glass`, `vocal` and `digi` wavetables. |
| `setPlay(p)` | Legacy play/stop wrapper (unused). |
| `clock` | Legacy facade: `clock.bpm` get/set, `clock.playing`. |
| `WORKLET_SRC` | AudioWorklet source: `crusher` (bit crusher), `rec-tap` (recorder capture, 4096-frame time-stamped chunks), `grains` (sample/slice/cloud source), FX LAB processors `smash`, `growl`, `shifter`, `stutter`, Creative FX processors `swarm`, `space`, `resonate`, `glacier`, the shared `ftanh()` saturator, and `master-limiter` (§ 16). |

### § 3 Music & transport

| Function | Description |
|---|---|
| `noteName(m)` | MIDI number → `"C4"`. |
| `mtof(m)` | MIDI number → Hz (A4 = 440). |
| `quantN(n, scale, root)` | Snap semitone `n` to the nearest scale degree relative to `root`, considering the neighbouring octaves (ties resolve downward). |
| `createTransport(engine)` | Beat clock with `on/emit`, `beatSec`, `beatAt`, `timeAt`, `setTempo`, `play(fromBeat?, delay = 0.08)`, `stop`, `seek`, `setLoop`, `loopCrossing` and `wrapLoop`. Live playback starts 80 ms ahead for clean scheduling; offline renders pass `delay = 0`. |
| `fmtPos(beat)` | Beat → `"003.2.4"`. |

### § 4 Parameters

| Function | Description |
|---|---|
| `p2n(p, v)` / `n2p(p, n)` | Parameter value ↔ 0…1 knob position for each curve; `n2p` quantises to `step`. |
| `fmtv(p, v)` | Readout formatting by unit (Hz/k, ms/s, %, ±int). |
| `class P` | A parameter. `modSum()` (Σ depth × cv), `modRange()`, `map(base, sum)` (linear/cents/custom), `effective()`, `apply()`, `applyLive()` (scheduler path: skips `set()` when the value moved < 0.02 % of the range), `setValue(v, silent)`, `refreshMod()` (registers control-rate params, creates source taps, re-applies the value, calls `onMod`), `render()` (knob arc, pointer, mod ring, live dot). |
| `arcP(cx, cy, r, a0, a1)` | SVG arc path. |
| `knobEl(p)` | Knob widget with drag, wheel, double-click, Alt-drag and right-click behaviours. |
| `selEl(p)`, `tgEl(p)` | Select and toggle widgets (undoable). |

### § 5 State, view, history

| Function | Description |
|---|---|
| `locateModule(m, beat, time)` | Call `m.locate` (or `m.reset`). |
| `syncToTransport(m)` | Phase-lock a module added during playback. |
| `wireTransport(engine)` | Subscribe the engine's transport events to its modules' hooks; on stop/seek it first calls every module's `cancelAfter(now)`. |
| `applyView()`, `s2w(x, y)` | Apply the pan/zoom transform; screen → scene coordinates. |
| `history.*` | `record, begin, end, run, mute, replace, undo, redo, clear, onChange`, plus getters `active/canUndo/canRedo/undoLabel/redoLabel`. `replace()` is atomic: if the change throws, the previous rack is restored before the error propagates. |
| `recAddModule`, `recRemoveModule`, `recCable`, `recAmount`, `recParam`, `recMove`, `recCollapse` | Command factories (called after the action). |
| `editDepth(c, v, {merge})` | Set a cable depth and record it. |
| `placeModule(m, x, y)` | The single writer of module position. |
| `snapshotState(m)`, `stateEditor(m)` | Undo for free-form module state (e.g. SEQ patterns). |
| `userTempo(v)` | Undoable tempo change. |

### § 6 Modules & selection

| Function | Description |
|---|---|
| `addModule(type, x, y, id?)` | Build the module, attach header behaviour, register it, sync it to the transport, and record undo. If `build()` throws, the partial module is torn down and `null` is returned. |
| `measure(m)` | Cache the rendered size, then `fitCanvases(m)`. |
| `fitCanvases(m)` | Size each module canvas's backing store to its real CSS width once laid out (canvases used to be drawn squashed horizontally, see § 14.3). |
| `removeModule(m)` / `removeModules(list)` | Full teardown (cables → snapshot → `m.free()` / `def.free(m)` → nodes → DOM) as one undo step. |
| `select(m, mode)` / `selectMany(list, mode)` / `pruneSelection()` / `syncSelection()` / `selectedMods()` | Selection model (`selSet`, `selMod`). |
| `beginModuleDrag(e, anchor, additive)` | Group move with a 3 px dead-zone; one undo step. |
| `boundsOf(mods)` | Bounding box in scene units. |

### § 7 Routing

| Function | Description |
|---|---|
| `mkTap(jack)` | Attach a 32-sample analyser so JS can read the jack's CV. |
| `canConnect(from, to)` | Type rules. |
| `connect(from, to, amount?)` | Create a connection (gain node, SVG, bookkeeping, undo). If the cable closes an audio loop, it is routed through a one-render-quantum `DelayNode` (`c.dly`, ≈ 3 ms) and the inspector shows "feedback (+3 ms)". |
| `audioPathExists(a, b)` | Is there an audio path from module `a` to module `b` (cables into jacks or audio-rate params)? Used by the feedback guard. |
| `setAmount(c, a)` | Apply depth (scaled into parameter units for modulation). |
| `disconnect(c)` | Remove the connection (records undo first). |
| `rewireParam(p, targets)` | Move modulation cables to new AudioParams (used by LFO waveform changes). |
| `updPlugs()` | Light up connected plugs. |
| `jackEl(j)`, `jackPos(o)`, `wpath(a, b)`, `drawWire(c)`, `layoutWires()` | Jack DOM and cable geometry. |
| `selectConn(c)` | Select a cable. |
| `startCable(e, jack)` | Interactive cable drag, including picking up an existing cable from an input. |
| `fireTrig(jack, t, vel, dur, note)` / `fireRel(jack, t, note)` | Dispatch trigger events; a throwing receiver is logged and skipped. |

### § 8–10 Inspector, navigation, clipboard, scheduler

| Function | Description |
|---|---|
| `showInsp()` | Rebuild the bottom bar (titles and labels are escaped). |
| `startMarquee(e)` | Rubber-band selection. |
| `fitView()` | Zoom to fit every module (0.28×–1.3×). |
| `isTextTarget(t)` | Is the event target an input/textarea/select/contentEditable? |
| `copyFragment()` / `pasteFragment(frag)` | Clipboard fragment build / place at the pointer. |
| `cloneBoundaryCables(mods, idMap, mode)` | Re-create cables crossing a duplicated selection. |
| `duplicateModules(mods, {cables})` | Duplicate to the right; one undo step. |
| `readTaps()` | Average each tapped jack's analyser buffer into `jack.cv`. |
| `pumpControl()` | `readTaps()` + `applyLive()` on all control-rate params. |
| `pumpSched(t, ahead)` | Call every module's `sched` (errors are swallowed). |
| `SCHED` | Live scheduler state: `look` (adaptive look-ahead), `min/max`, `interval`, `gaps` (ring of tick gaps), `late/lateMs`, `ticks/work`, `clock` ('worker' or 'page'). |
| `schedTick()` | One scheduler tick (Worker clock, 20 ms): adapt `look`, `pumpControl()`, late accounting, loop wrap, `pumpSched(t, t + look)`, `songTick()`. |

### § 11 Module definitions

`DEFS.osc`, `DEFS.poly`, `DEFS.drum`, `DEFS.filter`, `DEFS.crush`, `DEFS.echo`,
`DEFS.rev`, `DEFS.env`, `DEFS.lfo`, `DEFS.seq`, `DEFS.vca`, `DEFS.mix`, `DEFS.scope`,
`DEFS.out`, `DEFS.keys`, FX LAB's `DEFS.smash`, `DEFS.growl`, `DEFS.shift`,
`DEFS.stutter` and `DEFS.pump`, and Creative FX's `DEFS.swarm`, `DEFS.space`,
`DEFS.resonate`, and `DEFS.glacier`; see § 5.

FX LAB helpers:

| Function | Description |
|---|---|
| `fxNode(m, name)` | Create the module's worklet node (stereo out; meters only when not headless), or `null` when AudioWorklet is unavailable, in which case the module wires a bypass. |
| `fxKnob(node, setAP, def)` | Knob definition bound to a worklet AudioParam (`def.p` or `def.id`): audio-rate modulation targets plus a click-free `set`. |
| `fxSetNow(m, param, v)` | Jump a discrete AudioParam (mode selects) immediately. |
| `FXV.rgba / glow / grid / label / roundRect / noWorklet` | Shared drawing kit. `glow()` is a two-pass halo + core stroke (cheaper than `shadowBlur` on long paths). |
| `GROWL_V` | Vowel table shared by the worklet and the visual (formants, levels, mouth shapes). |
| `PUMP_SHAPES`, `pumpShape(name)`, `PUMP_N` | Preset curve functions → 32-point arrays. |
| STUTTER internals | `gateOn/gateOff` (sample-accurate gate automation), `setLen` (slice from tempo), `m.sched` auto-glitch, `m.cancelAfter`, `m.locate`. |
| PUMP internals | `shapeAt`, `gainOf`, `anchor`, `reanchor`, grid `m.sched`, `retrig` (trigger mode), `m.cancelAfter`, `def.save/load/pack/unpack`. |

Sequencer helpers:

| Function | Description |
|---|---|
| `seqDefaultSteps()` | 32 default steps (every 4th step on). |
| `seqPackSteps(S)` / `seqUnpackSteps(p)` | Columnar share codec for one pattern. |
| `m.isDefaultBank`, `m.fillBank`, `m.resetBank`, `m.setBank`, `m.refreshUI`, `m.stepDur`, `m.locate`, `m.recNote` | Per-instance SEQ API. Internally `drainQ()` advances the playhead queue from both `sched` and `draw`. |
| LFO internals | `rateHz()`, `remake(t, phase)`, `phaseWave(wave, phase)` (phase-shifted PeriodicWave from the spec's Fourier series), `relock()`, `m.setT`, `m.locate`, `m.free`. |
| REVERB internals | `buildIR()` (uses modulated values), `irKey()` (change detector), `queueIR()` (140 ms throttle). |
| `m.noteOn(raw, vel)`, `m.noteOff(raw)`, `m.allOff()` | Per-instance KEYS API. |

### § 12–14 Palette, render loop, serialisation

| Function | Description |
|---|---|
| `frame(t)` | Main rAF loop: budgeted round-robin module drawing (`UI.budget`, `UI.cursor`), cables, meter, readouts. |
| `rescaleCanvases()` | Re-rasterise every module canvas (`m.vizList`) when `devicePixelRatio` changes (monitor switch / browser zoom); modules with extra canvases implement `m.onDpr(ratio)` (SCOPE). |
| `migrate(d)` | Validate and upgrade schema (`MIGRATIONS`). |
| `modById(id)` | Module lookup. |
| `exportModule(m)` | Module → JSON (`id, t, n, x, y, c, p, s, mc`). |
| `cableRef(c)`, `refKey(ref)`, `findConnByRef(ref)`, `connectRef(ref, lookup)` | Id-based cable references (survive module re-creation). |
| `exportFragment(mods, {cables})` | Modules (+ internal cables) → fragment. |
| `serialize()` | Whole rack + tempo + song → patch. |
| `importFragment(frag, {keepIds, dx, dy, at})` | Fragment → live modules/cables; returns `{modules, conns, idMap, skipped}`. Ids are reused only if they look like `m<digits>`; each record's params/state are imported defensively. |
| `restoreTitle(m, name)` | Restore a saved title (only `"<TYPE> <n>"` is accepted) and advance the per-type counter. |
| `clearPatch()` | Remove all modules and reset the song. |
| `loadPatchData(d)` | Raw load (clear, song, tempo, import). |
| `deserialize(d)` | Undoable load plus fit view. |
| `loadBuiltin(name)` | Undoable built-in load. |
| `P_init`, `P_acid`, `P_drums`, `P_ambient` | Built-in racks. |

### § 15 Library & share

| Function | Description |
|---|---|
| `libRead()` / `libWrite(u)` | localStorage library I/O. `libRead` returns a null-prototype object, so any name (even `__proto__`) is an ordinary key. |
| `patchBlob(name)` | `serialize()` + name + date. |
| `uniqueName(n, u)` | "foo" → "foo 2". |
| `dl(obj, filename)` | Download JSON. |
| `fdate(t)` | Short locale date. |
| `refreshPresets()` | Rebuild the toolbar dropdown. |
| `loadUser(name)` | Load a saved patch. |
| `renderLib()` | Rebuild the library dialog. |
| `saveAs(defName)` | Prompt and save. |
| `importObj(o, fname)` | Import a bundle or a single patch into the library. |
| `SHARE.makeUrl()` | Rack → URL. |
| `SHARE.decode(hash)` | Hash → patch object (size-capped). |
| `SHARE.copy(text)` | Clipboard with fallbacks (execCommand, then prompt). |
| `SHARE.report()` | Byte-cost table in the console. |
| internal: `b64.enc/dec`, `deflate`, `inflate` (capped), `pack(opt)`, `packSong(idx)`, `unpack(json)`, `sig4` | Codec pieces. Links are written as `v: 2`. `unpack` detects packed vs saved state by shape, so links from the earlier (buggy) encoder still open with their patterns. |

### § 16–21

| Function | Description |
|---|---|
| `rec` | Recorder state: `{on, node, blocks, tStart, endBeat, tEnd, startBar…}`. |
| `recStartFn()` | Arm the tap; in bars mode, start the transport if needed and pick the next bar line. |
| `recBlock(t0, L, R)` | Receive a time-stamped block; finish once the end time is covered. |
| `recEndTime()` | End of the take: fixed (manual/transport stop) or `transport.timeAt(endBeat)`. |
| `recStopFn()` | Manual stop (with a 1 s watchdog in case blocks stop arriving). |
| `recFinish(tEnd)` | Disconnect, crop to `[tStart, tEnd)`, encode with `encodeWavPCM(…, 16)` and download. |
| `setMidi(p, ch, cc)` | Attach a MIDI CC mapping. |
| `noteInput.*` | `listeners, on, off, panic, record, setQwerty, releaseQwerty, handleKeyDown, handleKeyUp, enableMidi, midiMsg, setLearn, armLearn, clearLearnTarget, cc`. `record(note, vel)` writes into every record-armed SEQ (used by QWERTY, MIDI and KEYS' on-screen keys). |
| `anyDialogOpen()` / `closeAllPanels()` | Keyboard helpers: shortcuts are inert while a dialog is open; Esc closes everything. |
| `song` (model) | `{on, loop, bars, scenes[], lanes[], tracks (legacy), loopScene, sel, capture, starts[]}`. Scene = `{id, name, kind, bars, sweep, fx:{roll, gap, stutter}, seq:{seqId: bank \| -1}}`. Lane = `{key:'mId.paramId', mid, pid, home, vals:{sceneId: value}}`. |
| `song.sceneAt(beat)` | `{k, s, b0, len, frac}` for the scene under a beat (binary search over `starts`). |
| `song.bankFor(id, beat)` | Pattern for a SEQ at a beat: scene map, `-1` during a **gap** (last beat), `null` = not controlled. Falls back to legacy clips when there are no scenes. |
| `song.rollFor(id, beat)` | Synthetic roll step (`{on, ratch, vel}`) for roller SEQs in the last bar of a **roll** scene. |
| `song.snapshot(prune)` / `song.restore(d)` / `song.touch()` | Copy · validated load (hostile-safe; converts legacy clips to scenes) · recompute starts/total, bump `rev`, re-apply loop. |
| `makeLane(key, home, vals)` | Lane constructor. |
| `applySongToTransport()` | Loop region: the looped scene, else the whole song (loop on), else none. |
| `songTick()` | Stop at the song end (song mode, no loop). |
| `songCommit(label, before)` / `songEdit(label, fn)` | Undoable song edits. |
| `seqRole(seq)` / `ROLE_ICON` / `ROLE_COLOR` | Role of a SEQ from its cables: kick, snare, hat, perc, bass, lead, chords, other. |
| `songRollers()` | SEQ ids that play rolls (snare/clap, else the busiest hat/perc), cached. |
| `laneValueAt(L, a, p)` | Lane value inside a scene: own value, held value, or a sweep interpolated in the knob's curve space. |
| `songAutomate(T, time)` | Apply every lane at `time` (live scheduler and offline render). Yields to a knob the user is holding. |
| `songFills(T, t, ahead)` | Schedule STUTTER fills (`m.engage(t, dur)`) whose start falls in the look-ahead window; de-duplicated per pass (`T._fills`, reset on play/seek/loop). |
| `songSceneName(beat)` | Scene name for the toolbar position readout. |
| `songCapture(p, before)` | Called from `P.setValue` (user changes only): writes the value into the selected scene, creating the lane (home = value before the change); merged into one undo step per gesture. |
| `rng(seed)` | mulberry32 PRNG (deterministic variations). |
| `varyPattern(seq, from, role, R)` | Copy a pattern into a free bank with role-aware variation; returns the new bank. |
| `makeSong(style, size, seed)` | Generate scenes + lanes + variation patterns from the rack, as one undo step. `SONG_SIZES` holds the section lengths. |
| `songUI.toggle/open/close/isOpen/tick/flash` | Arranger panel (internal: `syncHead`, `addScene`, `delScene`, `renameScene`, `setBars`, `moveScene`, `varyScene`, `selectScene`, `renderGrid`, `sceneEl`, `cellEl`, `laneRow`). |
| `withHeadlessRack(engine, fn)` | Swap in a hidden rack bound to another engine, then restore. |
| `renderOffline({bars, tail, stems, onProgress, sampleRate})` | Offline render through the mastering chain (without the live limiter/clip/monitor) → `{files:[{name, L, R}], sampleRate, seconds, capped}`; `files[0]` is the float master, the rest are stems. |
| `encodeWavPCM(L, R, sr, bits)` | 16/24-bit PCM or 32-bit float WAV (used by the real-time recorder; exports use `encodeWavFile`, § 24). |
| `makeZip(files)` | Store-only ZIP writer (CRC-32). |
| `downloadBlob(blob, name)` | Trigger a download. |
| `exportUI.open()` / `close()` / `sync()` | Export dialog (§ 17). Internal: `go()` (render → `masterStage` → `encodeExport` → download + result card), `masterStage(raw, sr, target, fmt)` (ceiling − 0.5 dB for MP3), `reencode(k)` (same master, new format; re-runs the master stage when the headroom differs), `showResult`, `drawWave`, `tagsNow`. `close()` refuses while a render runs. |
| `boot(which)` | `startAudio()` → engine init → load patch (a built-in, `'shared'` or `'session'`) → autoplay. Ignored if already booted. |
| `latencyPref()` | Stored output-buffer mode (`interactive` / `balanced` (default) / `playback`), used by `startAudio()`. |
| `measureDsp(secs = 2)` | Render `secs` of the current rack offline with real control/scheduler ticks and return `{load, wallMs, secs}` (CPU seconds per audio second). Pauses live audio while measuring. |
| `perfUI.toggle()/tick()/close()` | Engine performance panel (4 Hz refresh). |
| `window.MODULAR.perf` | Console access: `measureDsp`, `SCHED`, `UI`. |

### § 23 Mastering

| Function / object | Description |
|---|---|
| `MASTER_STYLES` | The six styles. Each is `{label, icon, tag, color, low:[Hz, dB], mud:[Hz, dB], pres:[Hz, dB], air:[Hz, dB], glue:[thr dB, ratio, attack s, release s], density, sat, width, mono}` (values at Amount = 100 %). |
| `MASTER_TARGETS` | `stream` −14, `club` −8, `loud` −6 LUFS, `natural` (`lufs: null` = keep the mix level, peak-safe only). |
| `MASTER` | Live settings: `{on, style, amount, target, ceiling, width, mono, compare, matchAB}`. `width`/`mono` are `null` to follow the style. `compare`/`matchAB` are session-only (not saved). |
| `masterParams(M)` | Resolve the settings into processing values: EQ gains × amount, ratio `1 + (ratio − 1) × amount`, density and saturation × amount, width (override or `1 + (style − 1) × amount`), mono, ceiling. |
| `createMasterChain(engine)` | Build the chain on any engine: `input → trim → sub HP 20 Hz → low shelf → mud bell → presence bell → air shelf → glue compressor → density (SMASH worklet) → parallel saturation (2× oversampled tanh with even harmonics) → M/S matrix (side HP 120 Hz for mono bass, side gain = width) → limiter (live only) → A/B sum`. Returns `{input, output, nodes, limiter, density, meters, drive, abGain, apply(M), upgrade()}`. `apply` ramps every parameter (40 ms, click-free); `upgrade` inserts the worklet stages once they are registered. Offline chains skip the limiter. |
| `masterAutoGain(chain)` | Runs on every limiter meter message (~20 Hz, live only). Moves the limiter's `drive` toward `target − input short-term LUFS` (+ half the loudness the limiter is eating), clamped to −12…+18 dB, at ≈ 4 dB/s when far and ≈ 1 dB/s when close; frozen while stopped or when the input is below −45 LUFS. With **⚖ level-match**, it also matches the Original path to the mastered short-term loudness. |
| `masterUI` | The panel: `toggle(force)`, `sync()`, `isOpen()`, `tick(t)` (called from the render loop; redraws the EQ curve, spectrum and meters at 20 fps while open). Every control change goes through `commit(label, fn)`, an undoable history step. |
| `MASTER_DEFAULTS` | Copy of the initial settings (used by `masterRestore`). |
| `masterSnapshot()` | Saveable settings `{on, style, amount, target, ceiling, width, mono}` (patches, share links, undo). |
| `masterRestore(d)` | Validated load; anything missing or invalid → defaults. Calls `applyMaster()`. |
| `applyMaster()` | Push `MASTER` into the live chain and refresh the panel. Offline chains read `MASTER` when they are created. |
| `MasterLimiter` (worklet `master-limiter`) | Streaming true-peak limiter: params `drive` (dB), `ceiling` (dBTP), `release` (ms). 5 ms lookahead; the detector is the BS.1770 4× interpolator; the gain is a sliding minimum + moving average (no overshoot on detected peaks, no clicks); adaptive release (fast after isolated peaks, slow under sustained limiting). Posts `{inST, outST, outM, outI, tp, gr}` (input/output short-term, momentary, gated integrated since reset, true-peak hold, max gain reduction). The message `'reset'` clears the integrated meter and TP hold (sent on play). |

### § 24 Codecs & loudness

| Function / object | Description |
|---|---|
| `MP3_HT`, `MP3_SFB`, `MP3_WIN16` | ISO 11172-3 tables: the 32 Huffman tables (`[xlen, ylen, linbits, codes, lengths]`), scale-factor band edges per sample rate, and the synthesis window D[i]·2¹⁶ (analysis C = D/32). |
| `createMp3Encoder({sampleRate, channels, kbps, onProgress})` | MPEG-1 Layer III CBR encoder (32/44.1/48 kHz, 128–320 kbps). Returns `{encodeRange(L, R, f0, f1, frameOffset)}`, which encodes frames `f0…f1` of a signal; the absolute frame index sets the padding pattern, so segments encoded in parallel join into one valid stream. Pipeline: polyphase analysis → MDCT (long blocks) → alias reduction → joint M/S → outer loop (scale factors shaped by a simple masking estimate) / inner loop (global gain, galloping search) → Huffman (best table per region, count1) → frames with a bit reservoir. |
| `mp3InfoFrame(opt)` | The "Info" (CBR Xing) frame with frame and byte counts, so players show the exact duration and seek correctly. |
| `id3v2(tags)` | ID3v2.4 tag (UTF-8): `TIT2` title, `TPE1` artist, `TALB`, `TCON`, `TDRC` year, `TBPM`, `TSSE` encoder, `COMM` comment. |
| `mp3File(frames, opt)` | ID3 tag + Info frame + audio frames → the `.mp3` bytes. |
| `encodeFlac(chans, sr, bps, tags)` | Lossless FLAC, 16 or 24 bit: 4096-sample blocks, fixed predictors of order 0–4 (best per channel), the best of L/R, L/S, R/S, M/S per block, partitioned Rice coding, CRC-8/CRC-16, STREAMINFO + VORBIS_COMMENT (`TITLE`, `ARTIST`, …). |
| `kWeightCoefs(fs)` | BS.1770 K-weighting (pre-filter shelf + RLB high-pass) for any sample rate. |
| `measureLoudness(chans, fs)` | BS.1770-4 / EBU R128 from 100 ms hops: `{integrated, lra, stMax}` (integrated loudness, loudness range, max short-term) with the absolute (−70) and relative (−10 / −20 LU) gates. |
| `makeTpPhases()` / `TP_PHASES` | The four 12-tap phases of the BS.1770-4 Annex 2 reference 4× interpolator. |
| `truePeak(x)` | True peak (linear) of one channel. |
| `peakCurve(chans)` | Per-sample true peak across channels (linear in the signal, so computed once per gain search). |
| `limitTruePeak(chans, fs, {ceilingDb, gainDb, lookaheadMs = 5, releaseMs = 60, peaks, clipDb = 1.5})` | Offline limiter: optional soft clip for transients more than `clipDb` above the ceiling (tanh knee, ≤ 2.5 dB), then a lookahead true-peak limiter working on the exact true-peak curve of the clipped signal. No detected peak can overshoot. |
| `normalizeLoudness(chans, fs, {targetLufs, ceilingDb, maxGainDb = 24, onStep})` | Exact loudness targeting: gain → limit → measure → correct, up to 6 passes, until within 0.1 LU. Aims 0.5 dB under the ceiling. Returns `{chans, lufs, tp, gainDb, lra, iterations, reached}` (`reached` = within 0.3 LU). |
| `encodeWavFile(L, R, sr, bits, tags)` | WAV: 16-bit (TPDF dither), 24-bit PCM or 32-bit float; RIFF `LIST/INFO` tags (`INAM`, `IART`, `IPRD`, `IGNR`, `ICRD`, `ICMT`, `ISFT`). |
| `dither16(x)` | TPDF dither at 16-bit resolution (used before FLAC 16). |
| `CODEC_WORKER_SRC` | Worker source assembled with `fn.toString()` from the very same functions, so workers and page share one implementation. Commands: `mp3` (segment), `flac`, `master`. |
| `codecPool` | `hardwareConcurrency − 1` workers (1–6; Blob URL, then `data:` URL, then inline on the main thread). `master(L, R, sr, target, ceiling)`, `flac(…)`, `mp3(…)` (splits the song into one segment per worker with 2 warm-up frames each and joins the results), `size()`. |
| `EXPORT_FORMATS` | `mp3-320/256/192/128`, `wav-24/16/32`, `flac-24/16`: `{label, ext, mime, note}`. |
| `encodeExport(fmt, L, R, sr, tags, onProgress)` | Mastered audio → `Blob` in the chosen format. |

---

## 14. Changelog & known issues

A separate engine performance evaluation, with its changes and measurements, is in
[§ 15](#15-audio-engine-performance--scaling).

### 14.1 Fixed in this revision

A full review found 18 critical/high/medium issues, and all of them are fixed. Each fix
was re-verified in headless Chromium 141, both over `http://` and from `file://`.

| # | Area | Problem | Fix | Verified result |
|---|---|---|---|---|
| C1 | Engine | `mkNoise()` was a placeholder, so every noise source (OSC white/pink, DRUM noise layers, the whole **clap** engine) was silent. | Real white noise plus pink noise (Paul Kellet filter), normalised to a 0.95 peak. | Both buffers peak at 0.95; clap is audible. |
| C2 | OSC | The `Trig` input called undefined `fire`/`rel`. Patching a gate into it froze the sequencer, which then re-fired one step about 42×/s. | The broken jack is removed. Its slot is now the FM input (H4). `fireTrig`/`fireRel` also catch per-receiver errors, so one faulty module can never stall a sender. | With a deliberately throwing receiver, the SEQ keeps time (9 steps/s). |
| C3 | ENV | No `onRel`, so notes from KEYS/MIDI/piano never released. | `onRel: t => rel(t)` on the ENV Trig jack. | Level 0.5 while held → 0 after note-off. |
| C4 | Share | Links were labelled v1 but packed with the v2 codec, so **all sequencer patterns were lost**. | Links are written as `v: 2`. The decoder detects packed vs saved state by shape, so links made by the old encoder still open correctly. | Patterns survive the round trip, including a legacy link. |
| H1 | Security | Patch names, module titles and file names reached `innerHTML` (library rows, toasts, inspector, song lanes), allowing script injection from a crafted `.json`. | New `ht()` (text) and `esc()` helpers. `toast()` is text-only. Library rows, metadata, inspector and song labels are escaped. `restoreTitle` only accepts `"<TYPE> <n>"`. | An injected `onerror` payload fires 0 times (previously 6). |
| H2 | Share/Load | `DEFS['constructor']` etc. were truthy. A hostile link threw mid-load, wiped the rack and left no undo entry. | `DEFS` has a null prototype. `addModule` tears down and skips a module whose `build()` throws. Per-record import is defensive, and only `m<digits>` ids are reused. `history.replace()` rolls back to the previous rack if the load throws. Boot falls back to an empty rack if a shared patch fails. | Hostile link: invalid modules are skipped and the load is undoable (10 → 1 → 10). A forced mid-load exception restores the original 10 modules. |
| H3 | KEYS | `m.def.free = …` overwrote the shared definition, so deleting one KEYS released another's notes. | Per-instance `m.free`, called by `removeModule` alongside `def.free`. | Deleting KEYS #1 calls only KEYS #1's `allOff`. |
| H4 | OSC | The **FM Amt** knob scaled a gain node with no input. | New `FM` input jack (linear FM, depth set by FM Amt in Hz). | Zero crossings 1164 → 1677 with FM applied. |
| M1 | Toolbar | A second `#clr` handler replaced the undoable one, so one clear made 13 undo steps. | The duplicate handler is removed. | Clear = 1 undo step. |
| M2 | REVERB | Size/Decay/Damp/Diffuse modulation did nothing: the debounce restarted every frame, and `buildIR` read the un-modulated values. | `buildIR` uses `effective()`. Rebuilds are throttled (≤ 1 per 140 ms) and skipped for inaudible changes. | 12 distinct IRs in 2 s under LFO modulation (previously 1). |
| M3 | Params | OSC/POLY **Pitch** used the multiplicative `cents` mapping on a cents-valued knob, so the readout showed "0¢" while at +1200¢. | `cents:1` removed from both Pitch knobs (linear `base + cv·4800`). | A CV of 0.25 reads "1200¢". |
| M4 | ENV | Loop mode never played the release. | The release is scheduled for every timed gate, including loop cycles. | About 55 % of each loop cycle is spent in the release segment. |
| M5 | LFO | Synced LFOs ignored BPM changes, weren't bar-aligned, and leaked their oscillator on delete; retrigger left an output gap. | `m.setT` follows the tempo. `m.locate` restarts the oscillator at the transport-implied phase, using a phase-shifted `PeriodicWave`. `m.free` now runs on delete. The old oscillator plays until the new one starts. | 7 → 14 zero crossings per 2 s when the tempo doubles; value −1.00 at beat 3 for a 1/1 sine started at beat 2. |
| M6 | ECHO | Feedback up to 1.15 grew without bound; 🎲 could land there. | Soft saturator in the feedback loop (unity for small signals, ±1.5 ceiling). New `rnd:[lo,hi]` param option; echo Fb randomises within 0…0.85. | Fb 1.15 for 8 bars: stem peak 2.19 and finite; randomise max 0.847. |
| M7 | Output | Master and OUT "limiters" were plain compressors, and bounces peaked at +1.3 dBFS. | `mkSoftClip()` brick-wall soft clipper after the master compressor and after each OUT compressor. | Worst-case bounce peak 0.82–0.89 (previously 1.165). |
| M8 | Bounce | Ignored the master slider, started 80 ms late, silently capped at 600 s, and had undocumented stem tap points. | Offline master gain follows the slider. `transport.play(from, delay)` is used with delay 0 offline. The sequencer treats `nextT === null` (not 0) as "unset". Capping is reported in the dialog and a toast, and the dialog text documents the stems. | Peak ratio 2.01 for a 2× slider change; first sound at ~18 ms (compressor lookahead plus attack) instead of 92 ms; `capped: true` reported. |
| M9 | Song | Loading a built-in or clearing kept the old song mode/loop/length. | `clearPatch()` resets the song; undo restores it. | After `loadBuiltin`: song off, 8 bars. |
| M10 | Timing | Control-rate modulation ran only in rAF (which stops in background tabs), and the SEQ playhead queue only drained while the module was visible. | `pumpControl()` also runs on the 22 ms scheduler. `drainQ()` runs from `sched` as well as `draw`. | Queue length is 1 after 2 s of playback while collapsed. |

Compatibility notes:

* Patches that had a cable into the old OSC `Trig` jack load without that cable (the
  jack never worked).
* Share links created before this fix still decode, and now *with* their patterns.

### 14.2 Low-severity fixes

| # | Problem | Fix | Verified result |
|---|---|---|---|
| L1 | Debug `console.log` calls in the palette code. | Removed. | No console output while booting any preset. |
| L2 | Malformed help HTML (unclosed/nested `<li>`, orphan text). | Rewritten into well-formed *mouse / editing / playing & song* lists; also documents the feedback guard and bar-aligned recording. | No nested `li`, no stray text nodes. |
| L3 | Dead or duplicated code. | Removed `setPlay()`, the empty AudioParam doc block, the duplicate per-frame `posEl` write and the recorder's duplicate `encodeWav`. Each module's engine destructure is trimmed to the names it uses. The meter reuses one buffer. | Syntax check plus the full regression suite. |
| L4 | Stale section index and development-note comments. | Section index covers §§ 1–21 (with 5.5/6.5/9.5/9.6/15.5). The header documents the note protocol. "Patch/Step/Refactor" comments are replaced with section references. | – |
| L5 | `quantN` ignored neighbouring octaves. | Candidates include ±12; exact ties resolve downward. | PentMaj pc 11 → 12; PentMin pc 11 (tie) → 10. |
| L6 | Swing used pattern-index parity, so the feel flipped with odd lengths. | Swing uses an absolute grid counter `st.abs`. `locate()` derives it from the beat, and odd grid steps are placed swung-late. | 3-step pattern, swing 0.5: gaps 188/63/188/63… ms. |
| L7 | Acid preset VCA never closed (≥ 0.63). | Vel → VCA cable removed; ENV → VCA at 1.0; accents via ENV Vel = 0.5. | VCA minimum 0.000. |
| L8 | Fb knob overrode Echo Freeze. | Fb's `set()` is ignored while frozen; unfreezing restores the knob value. | Feedback stays at 1.0 after moving Fb while frozen. |
| L9 | On-screen KEYS notes weren't recorded. | New `noteInput.record()` used by QWERTY, MIDI and the on-screen keyboard. | Clicking C4 in step-record writes step 1. |
| L10 | Recorder started at the click, used ScriptProcessor on the main thread, and wasn't sample-exact. | New `rec-tap` AudioWorklet with time-stamped blocks (ScriptProcessor only as fallback). Bars mode starts on the next bar line, or with the transport if stopped; the end is defined in beats, and the take is cropped sample-exactly. | 2 bars @ 120 BPM = 4.0000 s; fallback: 1 bar @ 122 BPM = 1.967 s, first hit at the same offset as a bounce. |
| L11 | Delay-less feedback loops are muted by spec-compliant browsers. | `connect()` detects loop-closing cables (`audioPathExists`) and inserts a one-quantum `DelayNode`; toast plus inspector hint. | Self-loop and downstream loop get 2.9 ms delays; normal cables don't. |
| L12 | UI details. | Shortcuts are inert while a dialog is open. Esc closes everything (bounce, song, even from a text field). Knob drags are incremental (no jump on Shift). Canvases re-rasterise on `devicePixelRatio` changes (`rescaleCanvases`, SCOPE `m.onDpr`). Worklets fall back to a `data:` URL (work on `file://`). The AudioContext is created on the first click (`createEngine(null)` + `startAudio()`). The library uses null-prototype objects (`__proto__` is a valid name). | Space ignored under help; Esc closes help/bounce/song; Shift toggle mid-drag: 0.200 → 0.201 (no jump); canvas 414 → 828 px at DPR 2; worklet on `file://`: yes; `ENGINE.ac === null` before the click; `__proto__` patch stored and read back. |

### 14.3 FX LAB release (new modules)

* **Added:**
  * SMASH, GROWL, SHIFT, STUTTER and PUMP (§ 5.16);
  * the ☢ Filth Lab preset and its splash button;
  * the grouped palette with description tooltips;
  * an *fx lab* section in the help overlay.
* **Found and fixed along the way:** module canvases were rasterised at
  `module width − 16 px`, but *displayed* narrower (the jack columns take part of the
  row). Every visualiser in the app was drawn slightly squashed and blurry. It only
  became obvious with round shapes (SHIFT's phasor, GROWL's lips).
  `fitCanvases()` now sizes each canvas to its real width after layout.
* **Verified numerically** in OfflineAudioContexts:
  * SHIFT moves 1 kHz to exactly 1.2 kHz (up) / 0.8 kHz (down) for a 200 Hz shift,
    and stays finite at maximum feedback.
  * STUTTER repeats, reverses and rolls are sample-identical to the captured slice,
    and its bypass is bit-exact.
  * SMASH sums flat at Depth 0, lifts a quiet tone by +12 dB and trims a loud one by
    −5 dB.
  * GROWL has equal loudness across the morph, with brightness rising from U to I.
* **Verified functionally:**
  * PUMP curves survive save/load, share links and undo.
  * Stop closes STUTTER's gate and returns PUMP to unity.
  * Bounces of the Filth Lab preset are finite and under the ceiling.
  * All earlier regression suites still pass.

### 14.3b Song arranger release (scenes)

* **Replaced** the per-bar clip arranger with scenes: a part matrix, knob capture,
  automation lanes, sweeps, fills (roll / gap / stutter), loop-scene, vary, and
  ✨ Make Song (club / flow, short / medium / long, seeded variations). Old clip
  arrangements convert to scenes on load.
* **Engine hooks:**
  * SEQ `fire()` asks the scene model per step (pattern, gap, roll).
  * `songAutomate` and `songFills` run in the live scheduler tick *and* in both
    offline tick loops (bounce, DSP measurement), so rendered songs match playback.
  * STUTTER exposes `m.engage(t, dur)`.
  * `P.setValue` feeds capture.
* **Verified:**
  * **Make Song on Filth Lab:** roles are detected as bass/kick/snare/hat. The
    rendered 72-bar song has a real energy arc: Intro −18.8 dB (dark) → Build −16.3 →
    Drop −15.0 → Break −19.5 → Build 2 −19.9 → Drop 2 −14.4 (the peak) → Outro fading
    −16 → −45 dB.
  * **Gap and ending:** the drop gap is audible (−41 vs −19 dB), and there is silence
    after the end.
  * **Drums and Acid:** both get sensible structures.
  * **Mouse UX:** select+jump, drag-reorder (+undo), edge resize, cell toggle and
    paint, pattern chip, lane drawing, knob capture into the selected scene, loop
    scene (exact bar range), and a full undo chain back to the loop.
  * **Persistence:** share-link round trip (a 72-bar song = 1.4 KB link), save/load,
    and legacy conversion all work. Bounce defaults to the song length. Songs stop at
    their end.
  * **Hostile song data:** clamped (including a `constructor` scene type).
  * **Cost:** automation costs 0.008 ms per scheduler tick.

### 14.3c Mastering & export release

* **Added:**
  * a mastering chain on the master bus with six styles, Amount, loudness targets,
    live auto-gain, level-matched A/B, width, mono bass and a true-peak ceiling, and a
    panel with an EQ curve, spectrum and LUFS / TP / GR meters (§ 16);
  * a new export dialog: whole song or N bars → master → **MP3 / WAV / FLAC** with
    tags, result card (stats, player, one-click re-encode) and unmastered stems (§ 17);
  * from-scratch codecs and meters: MP3 Layer III encoder, FLAC encoder, dithered WAV
    writer, BS.1770-4 loudness, true peak, offline true-peak limiter, and a Web Worker
    pool so encoding never blocks the UI;
  * keys **M** (mastering) and **E** (export), help-overlay section, toolbar
    **✦ master** and **⬇ export** buttons.
* **Behaviour change (supersedes M8):** the monitor slider now sits *after* the
  mastering chain and no longer affects renders. Exports are set by the loudness
  target instead. `renderOffline()` returns the float render before limiting (it can
  exceed 0 dBFS); the export's master stage makes it peak-safe.
* **Found and fixed during the release review:**
  * The live limiter worklet also ran inside offline renders (set to a transparent
    ceiling), costing ~40 % of the render time for nothing. Offline chains now skip it,
    and the render steps every 2048 instead of 1024 frames. Filth Lab song export:
    ≈ 40 s → ≈ 16–20 s.
  * The true-peak detector used a 12-tap Hann-windowed sinc that under-read peaks by
    ~0.2 dB against the BS.1770 reference. It is now the BS.1770-4 reference filter
    (meter, offline limiter and live limiter).
  * Re-encoding a lossless master to MP3 from the result card skipped the MP3 headroom.
    It now re-runs the master stage when the headroom differs.
  * Durations could read "1:60" (rounding); the export title stuck to the first patch
    name; the auto-gain needed ~15 s to settle (now ≈ 4 dB/s when far from the target);
    the live limiter's interpolator used a modulo per tap (≈ 20 % cheaper now); the
    ceiling menu overflowed the mastering panel.

### 14.3d Mobile & native release

The app was made fully usable on phones and tablets without changing the desktop UI. Full description in
[§ 18](#18-mobile-tablet--native-app); the wrapper in [NATIVE.md](NATIVE.md).

* **Layout:** `touch` / `compact` / `land` modes; slim transport bar, bottom dock (Rack · Add · Keys · Play · Song · Master ·
  More), bottom sheets, floating selection bar, safe-area insets, visual-keyboard viewport tracking, landscape rail,
  tablet sizes, and verified 320 / 360 / 430 px phone widths.
* **Canvas:** one pointer-event state machine for mouse / touch / pen — pan with glide, pinch zoom, tap select, double-tap to
  focus a module, long-press to move, semantic zoom (LOD) for far-out views, animated fit / focus, ‹ › module stepping.
* **Patching:** drag with a lifted, snapping cable tip + edge auto-pan, **tap-to-patch**, dead-zone so taps never unplug,
  connected-jack popover, cable depth slider in the selection bar, and a per-module connection browser for dense racks.
* **Discovery:** searchable categorized Add sheet with persistent favorites and recently used modules.
* **Controls:** finger-sized hit areas that scale with zoom, knob value bubble, knob popover (slider, reset, per-cable depth),
  sideways-swipe hand-off to panning, tempo popover with tap tempo, drag-paint sequencer steps, multi-touch KEYS + on-screen piano.
* **Files / dialogs:** share-sheet saving (no blocked auto-downloads), in-app confirm / prompt, export result card scrolls into view.
* **Platform:** iOS audio session (silent switch, interruptions), wake lock, Media Session, Android back button, haptics,
  revisioned PWA cache, Capacitor 9 / Android API 37 project, adaptive assets, and Android foreground playback service.
* **Desktop improvements along the way:** toolbar no longer overflows below ~1700 px; the arrange-on-load `deoverlap` only
  runs on touch; drag-painting sequencer steps now follows the first step touched (paint *or* erase).
* **Fixed:** module move / drag handlers no longer leave listeners behind on `pointercancel`; `#app` is `position:fixed`
  (no iOS 100vh jump).

### 14.4 Known limitations and design notes

* **REVERB modulation is stepped.** Size/Decay/Damp/Diffuse changes rebuild the
  impulse response (at most ~7×/s, with fresh noise each time). Smooth sweeps need
  PreDly/LowCut/HiCut/Mix.
* **LFO relocking creates oscillators.** Every play/seek/loop relock of a synced LFO
  creates a new `OscillatorNode` (cheap, but visible in profilers).
* **Live safety clipper.** The live master ends in a soft clipper with its knee at
  −0.26 dBFS. The limiter before it holds the signal 1.5 dB lower, so it only acts on
  rare overshoots. Exports don't use it.
* **MP3 encoder: long blocks only.** There is no block switching, so very sharp
  transients can smear slightly (pre-echo) at 128–192 kbps; 256–320 kbps are clean
  in practice. Use WAV/FLAC for distribution.
* **No gapless info in MP3s.** There is no LAME tag, so decoders don't trim the
  encoder delay: decoded MP3s start with ≈ 24 ms of silence. Irrelevant for single
  tracks; audible only in gapless album playback.
* **Live mastering is a preview.** The live auto-gain rides slowly toward the target;
  the export measures the whole song and is exact. Expect the live loudness reading
  to wander ±1–2 LU around the target in dynamic songs.
* **Export time** is dominated by rendering the rack (≈ 5× real time for the 20-module
  Filth Lab preset on 4 cores, much faster for small racks). Renders are capped at
  10 minutes.
* **Feedback guard is conservative.** It assumes every module passes its inputs to its
  outputs, so it may add its 3 ms delay to a cable that doesn't strictly need it. It
  also can't see loops that only become audio-rate later (e.g. an LFO Rate cable
  becoming audio-rate when the LFO switches from a random to a periodic wave).
* **Compressor latency.** The per-OUT and master compressors add a few milliseconds of
  lookahead latency, visible as ~18 ms before the first hit in bounces/recordings of
  drum patches. Timing *between* events is unaffected.
* **Background tabs.** Browsers may throttle the 22 ms scheduler timer in hidden
  tabs. Tabs that are playing audio are normally exempt, but this is
  browser-dependent.

### 14.5 Testing

Run the dependency-free structural/build gate with:

```bash
npm test
```

With Python Playwright and Chromium installed, run the browser suites against both source and build:

```bash
python3 tests/core_smoke.py
python3 tests/mobile_smoke.py
npm run build && npm run serve
python3 tests/core_smoke.py http://localhost:8080/
python3 tests/mobile_smoke.py http://localhost:8080/
```

The suites use `page.evaluate` against the app's globals (`modules`, `connect`, `renderOffline`,
`SHARE`, `history`…) and real touch input through CDP. Coverage includes:

* Boot each preset from `file://` and `http://` and assert no console output.
* Export two bars as WAV and assert the integrated loudness and true peak with
  ffmpeg (`-af ebur128=peak=true`), and that MP3/FLAC decode without errors.
* Round-trip a share link and compare SEQ patterns.
* Load a hostile link or file and assert the rack survives and nothing executes.
* Record 2 bars at a known tempo and assert the WAV length.
* Use real mouse events (Playwright `page.mouse`) for knob drags: synthetic
  `PointerEvent`s can't take pointer capture.
* **Touch / mobile:** `python3 tests/mobile_smoke.py` (Playwright + Chromium, real touch via CDP) checks layout modes,
  pinch / pan / double-tap / long-press, knob drag + popover + sideways hand-off, drag- and tap-to-patch, sheets, undo,
  the piano and landscape / iPad / desktop layouts (§ 18.9).

---

## 15. Audio engine: performance & scaling

This section records an evaluation of the engine's efficiency and headroom, what was
changed as a result, and the rules that keep it scaling as modules are added.

### 15.1 How the engine uses the machine

Three things have to keep up, and they fail in different ways:

| Resource | What runs there | Budget | What failure sounds like |
|---|---|---|---|
| **Audio thread** | The Web Audio graph: every node *pulled* by the destination, every 128-frame block | 128 frames = **2.67 ms at 48 kHz**, every block, forever | **Dropouts / crackles** (buffer underrun) |
| **Main thread** | JS event generation (`schedTick` → `m.sched`: notes, drum hits, envelope automation), control-rate modulation, UI, drawing | Events are created `SCHED.look` ahead. A stall longer than that makes events late. | **Late / flammed notes** while the audio itself stays clean |
| **Helper threads** | Convolution tails (Chromium), the Worker clock, AudioWorklets' host | – | – |

Two Web Audio facts drive most of the design:

1. **A gain of 0 does not save CPU.** Everything upstream of a node that is
   connected toward the destination is rendered every block, audible or not. The only
   way to make an idle branch free is to disconnect it.
2. **`AnalyserNode`s are "automatic pull" nodes.** They are rendered even when
   nothing downstream listens. Every module visualiser therefore keeps its module's
   graph alive, which is fine as long as each module keeps its *own* idle branches
   unplugged.

### 15.2 Evaluation: what was measured and found

Method (reproducible; see § 15.6):

* **Audio-thread cost:** render a copy of the rack offline and divide wall-clock
  render time by audio time. This gives "% of one core".
* **Timing robustness:** play the Acid preset while freezing the main thread for
  N ms every 0.8 s, and count notes created after their scheduled time.
* **UI cost:** Chrome DevTools Protocol (CDP) metrics and per-frame timing.

All numbers come from a 4-vCPU cloud VM running headless Chromium 141 with software
rendering, so absolute values are pessimistic and noisy (±20% between sessions).
Before/after comparisons were therefore run **interleaved in the same browser
session**, and the minimum of 3–5 runs is reported.

Findings on the code as it was:

| # | Finding | Impact |
|---|---|---|
| E1 | **POLY rendered all 8 voices continuously** (16 oscillators + 8 filters), silent or not. | ~7.8% of a core per POLY at rest; 8 idle POLYs ≈ half a core. |
| E2 | **OSC, LFO, FILTER, ECHO and OUT rendered unused branches.** OSC had its noise players, pulse shaper and sub always running. LFO had the random engine and a 20 kHz "smooth" filter always in path. FILTER always ran its second biquad. ECHO modulated its delay times at zero wobble (forcing per-sample delay interpolation). OUT ran its compressor with the limiter off. | 17–40% of each module's cost was wasted. |
| E3 | **The CRUSH worklet** evaluated `Math.pow` and per-sample parameter lookups for every sample, even when parameters were constant. | ~2.5% of a core per instance. |
| E4 | **Fixed 120 ms look-ahead on a page timer:** any main-thread stall longer than 120 ms produced late notes, and page timers are throttled in background tabs. | With 250 ms stalls: 11 late notes in 10 s, worst 147 ms late. |
| E5 | **Stop did not cancel what was already scheduled.** | Up to one look-ahead of notes played after Stop; this blocked increasing the look-ahead. |
| E6 | **Control-rate modulation ran twice per cycle** (rAF and timer), and wrote a new `setTargetAtTime` event every time even when the CV hadn't moved. | Wasted main-thread time and automation-timeline churn, growing with every modulated knob. |
| E7 | **Every visible module redrew every frame with no budget.** | Canvas work ≈ 20% of the main thread at 52 modules, growing linearly with rack size. |
| E8 | **`latencyHint: 'interactive'`** (smallest buffer) was hard-coded. | Least headroom against audio-thread spikes, with no way to trade latency for stability. |
| E9 | **No way to see headroom.** | You found out you were over budget by hearing crackles. |

### 15.3 What changed (and measured effect)

| Change | Where | Measured effect |
|---|---|---|
| **POLY voice parking.** A voice's amp is disconnected from the output once its release tail is < −70 dB, and reconnected at note-on (`wake`/`park`). | `DEFS.poly` | Idle POLY **7.78% → 0.01%** of a core. Active cost scales with voices actually sounding. |
| **Branch gating.** OSC links only the selected source (and the sub only when audible), with fade-then-unlink after 80 ms (no clicks). LFO connects only the active engine and bypasses Smooth at 0. FILTER links biquad 2 only in 24 dB mode. ECHO unplugs the wobble LFO at 0. OUT links its compressor only while Limiter is on; its safety clipper no longer oversamples (the master's still does). A new `onMod` param hook re-gates when a cable makes a branch audible. | `DEFS.osc/lfo/filter/echo/out`, `P.refreshMod` | OSC **−40%**, ECHO **−40%**, OUT **−35%**, LFO **−20%**, FILTER **−17%** |
| **CRUSH fast path.** When all parameters are block-constant (the normal case), maths is hoisted out of the sample loop. Unpatched instances emit silence without running the chain. | worklet `CrushProc` | **−47%** |
| **Worker clock + adaptive look-ahead.** Ticks come from a dedicated Worker. `look = clamp(1.5 × worst recent gap + 40 ms, 100, 350 ms)` grows instantly on jank and relaxes slowly. Under-runs are counted. | `SCHED`, `schedTick` | 250 ms stalls: **11 → 1** late notes (the first stall, before adapting), worst 147 → 42 ms. 150 ms stalls: 2 → 0. |
| **Stop/seek cancellation.** `m.cancelAfter(t)` withdraws future DRUM hits, ENV triggers, POLY notes and SEQ CV automation. | `wireTransport`, modules | With the look-ahead forced to 350 ms: peak after Stop **0.23 → 0**. |
| **Control-rate path.** Runs once per scheduler tick (not in rAF), and `applyLive()` skips unchanged values. Removing the last cable now restores the knob's own value (a bug found along the way). | `pumpControl`, `P.applyLive` | Scheduler tick work 1.1 → 0.46 ms at 52 modules; no idle automation writes. |
| **UI frame budget.** On-screen modules draw round-robin within 6 ms/frame; the rest keep their last pixels and go first next frame. | `frame`, `UI` | Frame work stays ≈ 6–7 ms at 52 and 104 modules (previously unbounded). Average scheduler tick gap 47 → 19 ms (52 modules) and 190 → 18 ms (104 modules) on the test VM. |
| **Latency mode.** `balanced` is now the default; `interactive`/`playback` can be chosen in the perf panel (saved, applied on reload with the rack restored). | `latencyPref`, `startAudio` | More buffer headroom by default; selectable per machine. |
| **Perf panel + `measureDsp()`** (§ 15.6). | SECTION 22 | Headroom is visible before it becomes audible. |

Whole-rack result, for a dense 13-module "unit" (SEQ→OSC→FILTER→CRUSH→VCA→ECHO→REVERB
→OUT, plus LFO, drum lane and a constantly playing POLY; each unit has its *own*
reverb):

| Units (modules) | Before | After |
|---|---|---|
| 1 (13) | 36% of a core | 29% |
| 2 (26) | 81% | 46% |
| 4 (52) | 150% | 115% |

The remaining cost is dominated by what is actually sounding: one REVERB per unit
(≈ 5% each) and POLY voices that are really playing (the benchmark's four POLYs play
on every other 16th note).

Replacing the four reverbs with one shared reverb brings the rack to 49 modules and
**~80% of a core** on this VM (measured: 0.79–0.92). That is within one core, but above
the 50% comfort line, so on this machine it calls for the *safe* latency mode or fewer
sounding POLY voices. A typical desktop CPU has noticeably more single-thread headroom
than this VM, but use the perf panel's measurement on your own machine rather than
these numbers.

### 15.4 Capacity planning (for users)

* **Watch "DSP load" in the perf panel** (press **P**, then *measure DSP*).
  * Below **50%**: comfortable.
  * 50–80%: works, but other tabs or OS activity can cause crackles.
  * Above 80%: expect dropouts.
* **Reverbs are the most expensive module.** Use one REVERB on a MIXER output (a
  "send") instead of one per voice. Smaller **Size** is cheaper.
* **POLY costs per sounding voice.** Long releases keep voices alive; lower
  **Voices** or **Release** if a big chord pad pushes the load up.
* **Idle is free now.** Unused OSC waves, a 12 dB FILTER, zero-wobble ECHO and
  Limiter-off OUT cost little. A module only costs what it is doing.
* **If you hear crackles** with headroom apparently left, switch the latency mode to
  *safe*. If notes are late but the audio is clean, watch *late windows* and
  *tick gap* in the panel: something on the page (or another tab) is blocking the
  main thread.
* **Collapse modules you aren't watching.** Their visuals stop; their sound doesn't.

### 15.4b FX LAB cost

CPU per instance was measured with the § 15.6 harness. Absolute numbers move ±30%
between sessions on the test VM, so they are given **relative to CRUSH** in the same
run (CRUSH ≈ 1.3–1.9% of a core there). These are worst cases: STUTTER and PUMP are
retriggered on every 16th.

| Module | Relative cost | Notes |
|---|---|---|
| PUMP | ~0.4–0.6× | Native automation only. |
| SMASH | ~1.5× | 9 biquads per channel; the LR4 allpass compensation is folded into one biquad, block-wise filter stages, and mono inputs are processed once. |
| SHIFT | ~1.9× | Hilbert pair + feedback line; the carrier uses a rotation recurrence unless Shift is audio-rate modulated. |
| GROWL | ~2× | 3 ZDF resonators + 2 saturators per sample; coefficients are skipped when Morph/Formant/Reso are static. |
| STUTTER | ~1.6× engaged, ≈ a copy when idle | The idle fast path just records and passes through. |

Optimisations made before release, measured in isolation (8 instances, old vs new
processor, same session):

| Module | Speed-up | Change |
|---|---|---|
| SMASH | **3.2×** | LR4 LP+HP compensation → one Butterworth allpass (mathematically identical; output unchanged: +12.4 / −5.4 / 0.00 dB before and after); per-stage block loops instead of per-sample closures; mono inputs computed once. |
| GROWL | **2.3×** | `ftanh()` rational approximation for drive/grit; coefficients only recomputed on change. Output level unchanged to 0.001 RMS. |
| SHIFT | **1.2×** | Rotation recurrence instead of `cos`/`sin` per sample; no `%` per sample; `ftanh()` in the feedback path. |

### 15.5 Rules for module authors (keeping it scalable)

1. **Disconnect what can't be heard.** Never rely on `gain = 0` to save CPU. Gate
   branches by connecting/disconnecting them: fade out first, unlink after ~80 ms,
   and relink immediately on demand. Use `onMod` when a modulation cable can make a
   branch audible.
2. **Everything that runs ahead of the clock must be cancellable.** If `m.sched` or
   a trigger handler schedules something in the future, implement `m.cancelAfter(t)`.
3. **Schedule against audio time only.** Create events in `m.sched(t, ahead)` or in
   trigger handlers with the given time `t`. Never use `setTimeout` for musical
   timing.
4. **Register every persistent node with `m.node()`** and free per-instance
   resources in `m.free()`. Short-lived per-event nodes (DRUM hits) are fine, as long
   as they `stop()` themselves so the browser can collect them.
5. **Keep `draw()` cheap and allocation-free.** Reuse typed arrays, avoid
   `shadowBlur` on large paths, and draw only what changed where possible. The frame
   budget protects the rack from one slow visual, but not from death by a hundred cuts.
6. **AudioWorklet code** (FX LAB follows these; use `ftanh()` where saturation tolerates it): add a block-constant fast path, hoist `Math.pow`/divisions
   out of the sample loop, and emit silence early when unpatched.
7. **Control-rate parameters are for slow things.** Anything that must be smooth or
   audio-rate should declare `mod.targets` (AudioParams) instead.
8. **Use `m.ctx` only** (never globals), so the same code runs live, offline (bounce)
   and in `measureDsp()`.

### 15.6 Measuring

* **In the app:** the **perf** panel shows:
  * measured DSP load (`measureDsp()`), and browser-reported glitches where
    `AudioContext.playoutStats` exists;
  * sample rate, latency mode, base + output latency;
  * scheduler clock, adaptive look-ahead, tick gap p95/worst, late windows and tick
    work;
  * UI frame work vs budget, and modules drawn per frame;
  * graph size (modules, cables, persistent nodes, control-rate params, taps, POLY
    voices rendering).
* **In the console:** `await MODULAR.perf.measureDsp(4)` returns
  `{ load, wallMs, secs }`. `MODULAR.perf.SCHED` and `MODULAR.perf.UI` expose the live
  scheduler and frame stats.
* **Benchmark harness used for this evaluation.** The approach is Playwright with
  headless Chromium, injecting helpers that:
  * build N identical units;
  * render 8 s offline with the real control/scheduler ticks, excluding tick time
    from the measurement;
  * profile each module type (8 instances each, against a fixture);
  * run the main-thread stall test.

  Two lessons for reproducing it:
  * Suspend the live AudioContext while measuring, and never run two benchmarks at
    once: both skew results badly.
  * Compare builds interleaved in one session.
* **Caveat:** offline rendering runs convolution tails inline, while live Chromium
  moves long tails to a helper thread. `measureDsp()` therefore *overstates* REVERB's
  live audio-thread cost, which is a safe direction for a headroom gauge.

### 15.7 Architectural limits and roadmap

These are the next steps if racks need to grow much further:

* **Event generation still lives on the main thread.** The adaptive look-ahead and
  cancellation make it robust to stalls of up to ~350 ms. Beyond that, notes can be
  late.
  * **Next step:** move the sequencer clock and envelope/trigger generation into an
    AudioWorklet, so timing becomes sample-accurate and independent of the page.
  * **Catch:** DRUM/POLY voices are built from native nodes on the main thread, so
    those engines would also need worklet implementations. Sharing state efficiently
    (`SharedArrayBuffer`) requires cross-origin isolation (COOP/COEP headers), which
    plain static hosts such as GitHub Pages can't set. `postMessage` works without it.
* **Convolution reverb** is the heaviest module. An algorithmic reverb (FDN) in a
  worklet would be cheaper per instance and smoothly modulatable. Today's IR
  rebuilds are stepped.
* **Per-hit node creation in DRUM** (up to ~15 nodes per hat hit) is cheap today, but
  could use pooled voices at very high hit rates.
* **One AudioContext = one audio thread.** Browsers don't spread a single graph
  across cores. Beyond one core's worth of DSP, the answer is cheaper DSP (above),
  not more modules.
* **Song automation** is applied at the scheduler tick (live about every 20 ms;
  in exports every 2048 frames ≈ 43 ms), not as sample-accurate AudioParam ramps. That is inaudible for sweeps and
  section changes, but very fast *cut* automation (e.g. a filter jump exactly on a
  beat) can land up to a tick late. Pattern changes, gaps and rolls are
  step-accurate.
* **Visuals** run on the main thread with software-rendered canvases on some
  machines. An `OffscreenCanvas` in a worker would move them off the thread that
  generates events.

---

## 16. Mastering

Mastering is the last step between a mix and a release: tone balance, glue, density,
stereo image, and a loudness that matches where the track will be played, without
ever clipping. MODULAR has a mastering chain on the master bus, so you **hear the
master while you play**, and the export masters the file to the exact target.

### 16.1 Thirty-second version

1. Press **M** (or **✦ master**). Mastering is on by default (Streaming style, 70 %,
   −14 LUFS).
2. Click a **style** card. It applies instantly, with no clicks, while the song plays.
3. Pick a **loudness target**: *Streaming* (−14 LUFS), *Club* (−8), *Loud* (−6) or
   *Natural* (keep the mix level).
4. Toggle **Original ⇄ Mastered** to compare. Turn on **⚖ level-match** to hear the
   difference at equal loudness. Louder always *seems* better, and level-match removes
   that bias.
5. Press **E** and **Render & master**. The file lands on the target.

### 16.2 The panel

| Control | Function |
|---|---|
| **ON / OFF** | Mastering on/off. Off leaves the mix as it is, but the live output keeps its true-peak protection, and exports are still peak-safe. |
| **Original / Mastered** | A/B switch. *Original* is the bus before any processing. |
| **⚖ level-match** | While *Original* is selected, raise or lower it to the mastered short-term loudness, so you compare sound, not volume. |
| **Style cards** | Streaming, Club, Warm, Punchy, Open, Clean (see below). |
| **Amount** | 0–100 %. Scales the EQ moves, compression ratio, density, saturation and width of the style. 0 % is (almost) transparent; the loudness target still applies. |
| **Loudness target** | Streaming −14 LUFS · Club −8 · Loud −6 · Natural (no loudness change, peak-safe only). Shared with the export dialog. |
| **Display** | The combined EQ curve of the current style (in its colour), the live post-master spectrum behind it, and a gain-reduction bar on the right edge. |
| **Meters** | Big number: short-term loudness (3 s), green within 1.5 LU of the target. Chips: **I** integrated loudness since play, **TP** true-peak hold, **GR** limiter gain reduction. |
| **Width** | 50–160 % stereo width (side level). By default it follows the style. |
| **mono bass** | Sums everything below 120 Hz to mono (side high-pass). Tighter low end; safe on club systems and vinyl. By default it follows the style (all except Clean). |
| **peak** | True-peak ceiling: **−1 dBTP** (default; safe for streaming services and lossy codecs) or **−0.3 dBTP** (CD / club files that are never re-encoded). |

Every change is an undo step, is saved with the patch, and travels in share links.

### 16.3 Styles

Values are at Amount = 100 %; Amount scales them.

| Style | Character | Low shelf | Mud cut | Presence | Air | Glue comp | Density | Saturation | Width | Mono bass |
|---|---|---|---|---|---|---|---|---|---|---|
| ☁ **Streaming** | balanced, detailed, translates everywhere | 85 Hz +1.2 | 280 Hz −1.5 | 3.2 kHz +1 | 12 kHz +2.2 | −20 dB, 2:1, 20/180 ms | 0.12 | 0.15 | 110 % | yes |
| ⚡ **Club** | big low end, loud, tight & punchy | 60 Hz +2.8 | 260 Hz −2.2 | 2.5 kHz +1 | 11 kHz +1.5 | −22 dB, 2.6:1, 15/120 ms | 0.28 | 0.28 | 105 % | yes |
| ☀ **Warm** | tape glow, rounded lows, silky top | 110 Hz +1.6 | 350 Hz −0.6 | 2.8 kHz −0.5 | 10 kHz −1.2 | −20 dB, 2:1, 30/250 ms | 0.10 | 0.45 | 100 % | yes |
| ✊ **Punchy** | snappy transients, forward mids | 100 Hz +1.5 | 300 Hz −1.5 | 2.2 kHz +2 | 12 kHz +1 | −18 dB, 3:1, 45/90 ms (slow attack lets transients through) | 0.20 | 0.20 | 100 % | yes |
| ✺ **Open** | air, width & sparkle | 80 Hz +0.8 | 320 Hz −2 | 4 kHz +1 | 13 kHz +3.2 | −18 dB, 1.8:1, 25/200 ms | 0.12 | 0.10 | 130 % | yes |
| ✧ **Clean** | transparent polish, just louder & safer | 90 Hz +0.5 | 300 Hz −0.6 | 3 kHz +0.4 | 12 kHz +1.2 | −16 dB, 1.5:1, 30/200 ms | 0 | 0 | 100 % | no |

### 16.4 Signal chain

```text
bus ─► trim ─► sub HP 20 Hz ─► low shelf ─► mud bell ─► presence bell ─► air shelf
    ─► glue compressor (DynamicsCompressor, 8 dB knee)
    ─► density (the SMASH 3-band upward/downward engine, gentle)
    ─► parallel saturation (dry + 2×-oversampled tanh with a little even harmonic)
    ─► M/S: side → high-pass 120 Hz (mono bass) → width gain
    ─► true-peak limiter (worklet, 5 ms lookahead; drive = auto-gain)   [live only]
    ─► A/B sum (Mastered, or Original × level-match gain)
    ─► safety soft-clip [live only] ─► analyser/meter ─► monitor volume ─► speakers
```

* All parameter changes ramp (40 ms), so switching styles while playing is click-free.
* **Live auto-gain:** the limiter meters its input and output loudness. The drive
  follows `target − input short-term LUFS` (plus half of what the limiter is
  currently eating), at ≈ 4 dB/s when far from the target and ≈ 1 dB/s when close, so
  the preview settles on the target within a few seconds and then holds still. It is
  frozen while stopped and in quiet passages (input below −45 LUFS), so breakdowns
  don't get pumped up. *Natural* and OFF set the drive to 0.
* The live chain is a **preview**. It is close to the export, but the export is
  exact: it measures the whole song and sets one static gain (§ 17), instead of
  riding the gain like the live auto-gain does.
* Cost on the audio thread (measured at 48 kHz in Chromium): limiter ≈ 3.9 % of one
  core, density ≈ 2.1 %, the native EQ / compressor / saturation / M/S nodes ≈ 3 %, so
  about **9 % of one core** in total. Exports skip the live limiter (the exact one runs
  afterwards), which also makes the render stage faster.

---

## 17. Export: MP3, WAV, FLAC

### 17.1 The dialog

**⬇ export** (or **E**) opens a four-step dialog:

| Step | Options |
|---|---|
| **1 · what** | **whole song** (enabled when song mode has scenes; shows bars and duration) or **N bars** from the start; **+ tail** 0–30 s for reverb/delay tails (default 4 s). |
| **2 · master** | **mastering** on/off, the current **style** (click it to open the mastering panel), and the **loudness target** pills. Same settings as the panel. |
| **3 · format** | MP3 **320 / 256 / 192 / 128 kbps**, WAV **24-bit / 16-bit / 32-bit float**, FLAC **24-bit / 16-bit**. A one-line note says what each is for. The choice is remembered. |
| **4 · tags** | **title** (defaults to the patch name, and follows it until you type your own) and **artist** (remembered). Year, BPM, encoder and a "Mastered: style · target" comment are added automatically. |
| **stems** | Also export one **unmastered** 24-bit WAV per OUT module (up to 15), zipped. |

**Render & master** runs three stages with a progress bar: **① rendering** (offline,
faster than real time), **② mastering** (exact loudness + true peak), **③ encoding**.
The file downloads automatically, and a result card appears with:

* a waveform overview of the master;
* **integrated LUFS**, **true peak (dBTP)**, **loudness range (LU)**, duration and sample
  rate (green = on target / under the ceiling);
* a plain-language note (e.g. "Hits Streaming loudness exactly…", or, if the limiter
  would have had to crush the mix, what was reached and what to try instead);
* an audio player to listen to the exact file, and a download button;
* **same master, another format:** one click re-encodes the same master into any
  other format in a few seconds, without rendering again.

The export uses the live context's sample rate when it is 32, 44.1 or 48 kHz (the
rates MP3 supports), else 48 kHz.

### 17.2 Which target and format?

| You want… | Target | Format |
|---|---|---|
| Spotify, Apple Music, YouTube, Tidal, SoundCloud | **Streaming** −14 LUFS, peak −1 | WAV 24 or FLAC 24 to the distributor; MP3 320 for sharing |
| DJ sets, club play, a USB stick for CDJs | **Club** −8 LUFS | WAV 16 or MP3 320 |
| Maximum loudness (competitive EDM/dubstep masters) | **Loud** −6 LUFS | WAV 24 |
| Your own mix level, further processing elsewhere | **Natural**, or mastering off | WAV 32 float or WAV 24 |

Streaming services turn loud masters *down* to about −14 LUFS, so a −6 LUFS master is
not louder there, only more compressed. That is why Streaming is the default.

### 17.3 The master stage (exact loudness)

After the render, `normalizeLoudness` runs in a worker:

1. Measure the integrated loudness (ITU-R BS.1770-4 / EBU R128, gated).
2. Apply the gain needed to reach the target.
3. **Soft-clip** only the transients more than 1.5 dB above the ceiling (tanh knee,
   at most 2.5 dB). This keeps loud targets from making the limiter pump.
4. **True-peak limit** to the ceiling minus 0.5 dB: 4× oversampled detection with the
   BS.1770 reference filter, run on the exact true-peak curve of the clipped signal;
   5 ms lookahead; sliding-minimum + moving-average gain (no overshoot on detected
   peaks, no clicks); adaptive release (60 ms base; slower under sustained limiting).
5. Measure again and correct the gain; repeat (at most 6 passes) until within
   **0.1 LU** of the target.

*Natural* (or mastering off) skips the loudness steps and only makes the file
peak-safe. **MP3 gets 0.5 dB more true-peak headroom**, because lossy encoding creates
new inter-sample peaks. Re-encoding a lossless master to MP3 (or back) re-runs this
stage with the right headroom automatically.

### 17.4 Formats

| Format | Details |
|---|---|
| **MP3** 320/256/192/128 | MPEG-1 Layer III, CBR, joint stereo (M/S per frame), bit reservoir. An "Info" header gives players the exact duration and frame count; ID3v2.4 tags (UTF-8). Encoded in parallel: one segment per worker (up to 6), joined bit-exactly. |
| **WAV 24-bit** | PCM, no dither needed. RIFF `LIST/INFO` tags. |
| **WAV 16-bit** | PCM with TPDF dither (±1 LSB), so quiet fades don't turn into truncation distortion. |
| **WAV 32-bit float** | IEEE float, unclipped. |
| **FLAC 24 / 16** | Lossless (about 40 % smaller than WAV). Fixed predictors, best stereo decorrelation per block, partitioned Rice coding, Vorbis comments. 16-bit is TPDF-dithered first. |

All encoders are written from scratch inside `index.html` (SECTION 24); nothing is
downloaded.

### 17.5 Validation

Measured with ffmpeg 6 / libavcodec as the reference decoder and meter:

* **MP3:** every test file decodes without a single error or warning; segment joins
  are byte-identical to a single-threaded encode. Signal-to-noise ratio on a music
  test signal: **37.8 / 27.6 / 22.8 dB at 320 / 192 / 128 kbps** (LAME at the same
  rates: 27.8 / 23.9 / 20.7 dB). SNR is not a perceptual measure, and LAME has a real
  psychoacoustic model; the point is that the encoder is sound, not that it beats LAME.
  Speed: ≈ 16× real time per worker.
* **FLAC:** decodes **bit-exactly** (sample-for-sample identical to the input PCM);
  ≈ 8× real time.
* **Loudness:** integrated loudness and LRA match ffmpeg's `ebur128` filter within
  **0.05 LU**. Exports land on the target (Filth Lab preset): Streaming −14.0, Club
  −8.1, Loud −6.1 LUFS, identical in ffmpeg.
* **True peak:** the meter uses the BS.1770-4 reference interpolator, so it agrees
  with compliant meters, and the master stage aims 0.5 dB under the ceiling. ffmpeg's
  meter (a different, 192 kHz resampler) reads 0.4–0.7 dB higher on dense, heavily
  limited material. With the default −1 dBTP ceiling, ffmpeg measured: Streaming
  WAV −1.1 / FLAC −1.0; Club MP3 320 −1.3 (after decoding); Loud WAV −0.8. For that
  last file, the BS.1770 reference filter reads −1.49 dBTP and a 16× Kaiser-windowed
  reference reads −1.25 dBTP, so it complies with −1 dBTP on a compliant meter.
* **Tags:** title/artist read back correctly by ffprobe for MP3 (ID3v2.4), WAV
  (INFO) and FLAC (Vorbis comments).
* **Speed:** a 66 s song of the Filth Lab preset (20 modules) exports in about 16–20 s
  in headless Chromium on 4 cores: render ≈ 11–14 s, master ≈ 3 s, encode ≈ 1.5–3 s.
  Simple patches are much faster (8 bars of Acid: 4.5 s including MP3).

---

## 18. Mobile, tablet & native app

The same `index.html` adapts to the device. Nothing about the desktop experience changed; everything
below is gated by two CSS classes that SECTION 1.5 of the script puts on `<html>`:

| Class | When | What changes |
|---|---|---|
| `touch` | primary pointer is coarse (`@media (pointer:coarse)`), or `?ui=touch` | finger-sized controls, no hover states, no GPU-heavy blur, no idle animations, pinch / long-press / tap gestures |
| `compact` | viewport < 1100 px wide or < 480 px tall, or a touch device < 1500 px wide (phones, all iPads), or `?ui=touch` | the **app layout**: slim transport bar, canvas, bottom **dock**, bottom **sheets** |
| `land` | `compact` and a landscape phone (height < 520 px) | the dock becomes a left rail; sheets slide in from the right |

Recommended use: **portrait** for patching and tweaking, **landscape** for the sequencer and the song
arranger (more width). Tablets get the same layout with bigger sheets; the toolbar on a ≥ 1500 px touch screen or a desktop
stays the classic one.

### 18.1 Screen layout (compact)

```
┌──────────────────────────────────────────────┐
│ ◆  ▶  ■  [124]  001.2.3·Drop      ↶  ↷       │  transport bar (level meter = thin line under it)
├──────────────────────────────────────────────┤
│        [⤢ fit] [−] [＋] [▢ multi-select]      │  floating view controls
│                                              │
│              the canvas (rack)               │  pinch · drag · double-tap
│                                              │
│  ‹  OSC 1  ›  [⤢] [⧉] [🎲] [🗑]               │  selection bar (cable: depth slider)
├──────────────────────────────────────────────┤
│ Rack  Add  Keys  ▶ Play  Song  Master  More  │  dock
└──────────────────────────────────────────────┘
```

* **Rack** — every module, left → right; tap one to jump to it.  **Add** — module picker; the new module is placed in free
  space near the view centre and zoomed into.  **Keys** — on-screen piano (§ 18.4).  **Play** — transport (also in the bar).
  **Song** — the arranger, full-stage.  **Master** — the mastering panel above the dock.  **More** — patch select / save /
  library / share / clear, **export** and record, monitor volume, engine performance, MIDI (only where Web MIDI exists),
  fit view, help and (web only) *Install app*.
* Sheets slide up (right in landscape), close with ✕, a swipe down on the handle, a tap on the dimmed background, or
  Esc / the Android back button.
* The first tap on the start screen creates the audio context (browser rule); after that the rack starts playing as on desktop.

### 18.2 Gestures

| Gesture | Does |
|---|---|
| Drag background (or a module's dead surface) | pan — keeps gliding after release |
| Pinch | zoom around the fingers (and pan with them) |
| Tap a module / tap background | select / clear selection |
| **Double-tap** a module (header, body) | zoom to it, full width — knobs become thumb-sized |
| Double-tap empty canvas | fit the whole rack |
| Long-press a module (0.4 s) | pick it up and move it (at any zoom) |
| Drag a module's header | move it (undoable) |
| Drag a knob up / down | turn it; a read-out floats above the finger; haptic tick at the end stops |
| Swipe **sideways** starting on a knob | pans the canvas instead of turning the knob |
| **Tap a knob** | popover: big slider, ↺ reset, MIDI learn, and one **depth slider per modulating cable** (+ remove) |
| Double-tap a knob | reset to default |
| Drag from a jack | patch a cable (§ 18.3) |
| Tap a connected **input** jack | list its cables; tap a name to edit that cable, ✕ to unplug |
| Tap the BPM field | tempo popover: − / + buttons, slider, typed value, **tap tempo** |
| ▢ (multi-select) on | tap headers to add/remove, or drag a box on the background |
| Sequencer grid | touch a step to toggle; **drag paints** on (or off if the first step was on); pick a lane to draw pitch / velocity / gate… |
| 2nd finger while a knob is held | fine — two knobs, or a knob and a pad, can be played at once |

**Semantic zoom:** zoomed far out (below ≈ 0.4×) modules turn into labelled, tappable blocks and stop drawing — an overview
that is also much cheaper on the CPU. Zoom in to use their controls.

### 18.3 Patching by touch

Two equivalent ways, mix them freely:

1. **Drag** from an output ◯ (or from a connected input, to re-route) toward a valid destination. The cable end is
   drawn ~30 px **above** your fingertip so you can see it, with a ring; it **snaps** to the nearest compatible input jack
   or modulatable knob within ~34 px (valid targets pulse), and the canvas **auto-scrolls** when you hold it near an edge.
   Release to connect; release on nothing to drop it. A press only becomes a drag after a small dead-zone, so a tap never
   unplugs anything.
2. **Tap-to-patch:** tap an output (it glows; a pill at the top says what to do), then tap an input jack or a knob. You may
   pan and zoom between the two taps — a tap on the background, ✕ or Esc cancels.

The selection bar then shows the new cable with a large depth slider, ⇅ invert, 1:1 and unplug.

### 18.4 On-screen piano

**Keys** opens a multi-touch keyboard (≈ 9 keys in portrait, more in landscape; −8va / +8va). It feeds the same note hub as
the QWERTY piano and MIDI, so it plays every **KEYS** module whose *Listen* is on; touching a key lower makes it louder, sliding
across keys glissandos. If the rack has no KEYS module (or it is not patched) a one-line hint and an *＋ add KEYS* button appear.
The KEYS module's own mini keyboard is multi-touch too.

### 18.5 Files, sharing, dialogs

* **Export** never auto-downloads on a phone (that needs a user gesture and is blocked on iOS): when the render finishes
  the result card offers **⤓ Save / share** (system share sheet: *Save to Files*, AirDrop, Drive…) and, if you ticked stems,
  **⤓ Save stems (.zip)**. Desktop keeps the automatic download.
* **Share** opens the system share sheet with the link (web) or a `.modular.json` file (native app without a public URL).
  Import a patch file with *More → Library → import…*.
* `window.confirm` / `prompt` were replaced by in-app dialogs (`uiConfirm` / `uiPrompt`): they work in web views, sit above the
  on-screen keyboard and never interrupt the audio session.

### 18.6 What was added to the code (map)

| Where | What |
|---|---|
| CSS SECTION 11 | all touch / compact / landscape styling, sheets, dock, piano, popovers, LOD |
| Script 1.5 | `UIM` (`touch` / `compact` / `land`), `uimApply()` on resize & rotation |
| 1.6 | `uiDialog`, `uiConfirm`, `uiPrompt`, `icon()` (inline SVG icons) |
| 1.7 | **`NATIVE`** — Capacitor bridge: save/share, haptics, lifecycle, URL open, Android background playback |
| 4 | `knobEl`: dead-zone, 200 px sweep, bubble, tap → popover, armed-cable drop, sideways → pan |
| 5 | `applyView` (LOD), `deoverlap` / `settleRack` (touch-sized modules are taller than the desktop presets assume) |
| 7 | `startCable` (drag + snap + lift + edge auto-pan), `patchArm` (tap-to-patch), `cableTargets` |
| 8 | `showInspCompact` — the floating selection bar |
| 9 | canvas gesture state machine (pan / pinch / glide / tap / long-press), `focusModule`, `stepModule`, `fitView(true)` |
| **25** | layout re-parenting, sheets, dock, popovers, piano, audio session / lifecycle, double-tap synthesis, swipe-to-dismiss |

The toolbar buttons keep their ids and handlers; in compact mode they are **re-parented** into the *More* sheet (and moved
back on desktop), so every feature has exactly one implementation.

### 18.7 Design notes & gotchas

* **Hit areas** – jacks get extra padding cancelled by a negative margin (layout unchanged) and it scales with `1/zoom`
  (`--iz`) so a jack stays easy to hit when zoomed out. Do **not** make `.jack` `position:relative` with a `::before`; and keep
  the two `.jack:hover` rules un-wrapped: in Chromium, with no `:hover` rule on the jack, touches on the small round plugs were
  resolved to an ancestor (reproduced in touch emulation; the flattened `html.touch` override removes the sticky glow).
* **Double-tap** is synthesised (`dblclick` from two quick taps) because iOS does not send one when `touch-action:none`;
  the browser's own `dblclick` is swallowed so handlers never run twice. Two quick taps on one spot = double-tap, so tap a
  toggle twice *slowly*.
* **Inputs** are 16 px on phones (iOS zooms the page on smaller fonts) and the BPM field is read-only (tap → popover).
* **Performance** – touch drops `backdrop-filter`, idle cable animation and far-zoom drawing; canvases are not redrawn while
  the rack is in LOD.
* `touch-action:none` on the canvas means the browser never scrolls or zooms it, so gestures are never cancelled
  (`pointercancel`); scrollable panels opt back in (`pan-y`).

### 18.8 Native app

See **[NATIVE.md](NATIVE.md)** for the Capacitor project: Android is committed; iOS is generated on macOS with
`npm run add:ios`. Use `npm run assets`, `npm run ios|android`, or `npm run build:android`; the guide includes the
release checklist and platform limits. The web app needs no changes to run inside
the wrapper; `NATIVE` uses the Share / Filesystem / Haptics / App plugins when present and web APIs otherwise.

As a **PWA** (no store): host `index.html`, `manifest.webmanifest`, `sw.js` and `icons/` on HTTPS (e.g. `npm run build`
then upload `www/`); browsers offer *Install app* / *Add to Home Screen*, and the app then runs full-screen and offline.

### 18.9 Testing on touch

* Chromium device emulation (`has_touch=True, is_mobile=True`) and CDP `Input.dispatchTouchEvent` give real touch sequences
  (Playwright's `touchscreen.tap` only taps; use a CDP session for drags and two-finger pinches).
* Wait > 350 ms between test taps near the same spot, or they become a double-tap (zoom-to-module).
* Keep coordinates in CSS pixels (not device pixels).
* Also test: rotation mid-gesture, the Android back button (`closeTopmost()`), an interrupted `AudioContext`, a 320 px wide
  screen, and iPad split view.
* `tests/mobile_smoke.py` automates the list below (exit code 0 = pass; pass a URL to test a served build).
* Things verified in emulation: pinch zoom, glide, long-press move, header drag + undo, knob drag / popover / double-tap
  reset / sideways pan hand-off, drag-patch with snap, tap-to-patch, connection browser, Add search/favorites,
  320–430 px layout matrix, connected-jack popover, sheets, piano chords and glissando, sequencer paint,
  multi-select marquee, all 20 module types add / focus / popover without errors,
  export → save/share on a simulated iPhone, Capacitor bridge with a mocked `Capacitor` object.
