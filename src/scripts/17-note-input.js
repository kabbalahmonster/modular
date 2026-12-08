/* =============================================================================
 * 19 · NOTE INPUT HUB (QWERTY · Web MIDI · MIDI learn)
 * ==========================================================================*/
/** Store a MIDI CC mapping on a parameter (also used when loading patches). */
function setMidi(p, ch, cc) {
  p.midi = { ch, cc };
  if (p.el) p.el.title = 'MIDI CC' + cc + (ch ? ' · ch ' + ch : '');
}
const noteInput = {
  qwerty: false,           // computer keyboard acts as a piano
  qBase: 60,               // MIDI note of the "A" key (C4); Z/X shift by octaves
  learn: false,            // MIDI-learn mode
  learnTarget: null,       // parameter waiting for a CC
  _down: new Map(),        // physical key code → note (so key-up always matches key-down)
  _midi: null,
  /* physical key → semitone above qBase (piano layout on the home + top rows) */
  QMAP: { KeyA:0, KeyW:1, KeyS:2, KeyE:3, KeyD:4, KeyF:5, KeyT:6, KeyG:7, KeyY:8, KeyH:9,
          KeyU:10, KeyJ:11, KeyK:12, KeyO:13, KeyL:14, KeyP:15, Semicolon:16, Quote:17 },

  /* ---------------- dispatch ---------------- */
  /** KEYS modules that should react (Listen on + matching MIDI channel). */
  listeners(ch) {
    return modules.filter(m => m.type === 'keys' && m.params.listen.value &&
      (ch == null || m.params.chan.value === 'all' || +m.params.chan.value === ch));
  },
  on(note, vel, ch) {
    if (HEADLESS) return;
    this.listeners(ch).forEach(m => m.noteOn(note, vel));
    this.record(note, vel);
  },
  off(note, ch) {
    if (HEADLESS) return;
    this.listeners(ch).forEach(m => m.noteOff(note));
  },
  panic() { modules.forEach(m => m.allOff && m.allOff()); this._down.clear(); },
  /** Write a note into every record-armed SEQ (QWERTY, MIDI and on-screen keys). */
  record(note, vel) {
    if (HEADLESS) return;
    modules.forEach(m => { if (m.recNote && m.state.rec) m.recNote(note, vel); });
  },

  /* ---------------- computer keyboard ---------------- */
  setQwerty(on) {
    this.qwerty = !!on;
    if (!on) this.releaseQwerty();
    $('#kbd').classList.toggle('on', this.qwerty);
    toast(on ? 'piano keys ON · Z/X = octave · Esc = off' : 'piano keys off');
  },
  releaseQwerty() {
    for (const n of this._down.values()) this.off(n, null);
    this._down.clear();
  },
  /** Called first by the global keydown handler. Returns true if the key was consumed. */
  handleKeyDown(e) {
    if (!this.qwerty || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      e.preventDefault();
      if (!e.repeat) {
        this.qBase = clamp(this.qBase + (e.code === 'KeyZ' ? -12 : 12), 24, 96);
        toast('octave: C' + (this.qBase / 12 - 1));
      }
      return true;
    }
    const k = this.QMAP[e.code];
    if (k == null) return false;
    e.preventDefault();
    if (e.repeat || this._down.has(e.code)) return true;
    const note = this.qBase + k;
    this._down.set(e.code, note);
    this.on(note, .8, null);
    return true;
  },
  handleKeyUp(e) {
    if (!this._down.has(e.code)) return;
    const n = this._down.get(e.code);
    this._down.delete(e.code);
    this.off(n, null);
  },

  /* ---------------- Web MIDI ---------------- */
  async enableMidi() {
    if (this._midi) return toast('MIDI already enabled');
    if (!navigator.requestMIDIAccess)
      return toast('Web MIDI not supported in this browser (try Chrome or Edge)');
    try { this._midi = await navigator.requestMIDIAccess(); }
    catch (e) { return toast('MIDI access was denied'); }
    const bind = () => {                                   // (re)bind on hot-plug too
      let n = 0;
      this._midi.inputs.forEach(inp => { inp.onmidimessage = ev => this.midiMsg(ev.data); n++; });
      $('#midi').classList.toggle('on', n > 0);
      return n;
    };
    this._midi.onstatechange = bind;
    const n = bind();
    toast(n ? n + ' MIDI input' + (n > 1 ? 's' : '') + ' connected'
            : 'MIDI ready — no devices found yet (plug one in)');
  },
  midiMsg(d) {
    if (HEADLESS) return;
    const st = d[0] & 0xF0, ch = (d[0] & 0x0F) + 1;
    if (st === 0x90 && d[2] > 0)            this.on(d[1], d[2] / 127, ch);
    else if (st === 0x80 || st === 0x90)    this.off(d[1], ch);
    else if (st === 0xB0) {
      if (d[1] === 123 || d[1] === 120) this.panic();        // all notes / sound off
      else this.cc(ch, d[1], d[2]);
    }
  },

  /* ---------------- MIDI learn ---------------- */
  setLearn(on) {
    this.learn = !!on;
    if (!on) this.clearLearnTarget();
    $('#learn').classList.toggle('on', this.learn);
    toast(on ? 'MIDI learn: click a control, then move a knob on your controller (right-click = clear)'
             : 'MIDI learn off');
  },
  armLearn(p, clear) {
    this.clearLearnTarget();
    if (clear) { p.midi = null; p.el.title = ''; toast('cleared mapping for ' + p.label); return; }
    this.learnTarget = p;
    p.el.classList.add('learn');
    toast('now move a controller for “' + p.label + '”');
  },
  clearLearnTarget() {
    if (this.learnTarget && this.learnTarget.el) this.learnTarget.el.classList.remove('learn');
    this.learnTarget = null;
  },
  /** A CC arrived: either bind it to the armed control, or drive mapped controls. */
  cc(ch, cc, val) {
    if (this.learnTarget) {
      const p = this.learnTarget;
      this.clearLearnTarget();
      setMidi(p, ch, cc);
      toast(p.label + ' ← CC' + cc + ' (ch ' + ch + ')');
      return;
    }
    const n = val / 127;
    for (const m of modules) for (const p of m.plist) {
      if (!p.midi || p.midi.cc !== cc || (p.midi.ch && p.midi.ch !== ch)) continue;
      if (p.k === 'knob')        p.setValue(n2p(p, n));
      else if (p.k === 'toggle') p.setValue(val >= 64 ? 1 : 0);
      else if (p.k === 'select') p.setValue(p.opts[Math.min(p.opts.length - 1, Math.floor(n * p.opts.length))]);
    }
  }
};
/* In learn mode, swallow clicks on any control and arm it instead.
   Capture phase = runs before the knob/select/toggle handlers. */
['pointerdown', 'click'].forEach(type => document.addEventListener(type, e => {
  if (!noteInput.learn) return;
  const w = e.target.closest && e.target.closest('[data-param]');
  if (!w) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (type !== 'pointerdown') return;
  const m = modById(w.dataset.mod), p = m && m.params[w.dataset.param];
  if (p) noteInput.armLearn(p, e.button === 2);
}, true));
window.addEventListener('keyup', e => noteInput.handleKeyUp(e));
window.addEventListener('blur', () => noteInput.panic());          // never leave notes stuck

/* ---------------------------------------------------------------------------
 * 11.9b · KEYS — keyboard / MIDI input module
 * ---------------------------------------------------------------------------
 * Outputs:  Gate  (trig)  mono-style, legato-aware: one gate for the whole phrase
 *           Notes (trig)  every note on/off with its note number → POLY
 *           Pitch (CV)    (note-60)/48, matches the OSC Pitch knob at depth 1.0
 *           Vel   (CV)    last velocity
 * ------------------------------------------------------------------------- */
