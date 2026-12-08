/* =============================================================================
 * 3 · MUSIC THEORY & CLOCK
 * ==========================================================================*/

const NOTE = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

/** MIDI note number -> "C4" */
const noteName = m => NOTE[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);

/** MIDI note number -> frequency in Hz */
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

/** Scale tables (semitone offsets from the root). 12 entries = no quantisation. */
const SCALES = {
  Chromatic: [0,1,2,3,4,5,6,7,8,9,10,11],
  Major:     [0,2,4,5,7,9,11],
  Minor:     [0,2,3,5,7,8,10],
  Dorian:    [0,2,3,5,7,9,10],
  Phrygian:  [0,1,3,5,7,8,10],
  Lydian:    [0,2,4,6,7,9,11],
  Mixolyd:   [0,2,4,5,7,9,10],
  HarmMin:   [0,2,3,5,7,8,11],
  PentMin:   [0,3,5,7,10],
  PentMaj:   [0,2,4,7,9],
  Blues:     [0,3,5,6,7,10],
  Whole:     [0,2,4,6,8,10]
};

/** Snap a semitone value to the nearest degree of `sc`, relative to `root`. */
function quantN(n, sc, root) {
  if (sc.length >= 12) return n;                       // chromatic: nothing to do
  const oct = Math.floor((n - root) / 12);
  const pc  = ((n - root) % 12 + 12) % 12;
  /* candidates include the neighbouring octaves' degrees, so e.g. pitch class 11
     in PentMaj snaps UP to the next root (distance 1) rather than down to 9 (2).
     Candidates are scanned low → high, so exact ties resolve downward. */
  let best = sc[0], bestDist = 99;
  for (const off of [-12, 0, 12]) {
    for (const s of sc) {
      const d = Math.abs(s + off - pc);
      if (d < bestDist) { bestDist = d; best = s + off; }
    }
  }
  return root + oct * 12 + best;
}

/**
 * Clock divisions, expressed in BEATS per step.
 * Used by the Sequencer (step length), Echo (delay time) and LFO (sync rate).
 * The long divisions at the top give very slow LFO sweeps; note that the Echo's
 * DelayNode is capped at ~3.9 s so it will clamp on the longest ones.
 */
const DIVS = {
  '16/1': 64, '8/1': 32, '4/1': 16, '2/1': 8,
  '1/1': 4, '1/2': 2, '1/4': 1, '1/4T': 2/3,
  '1/8': .5, '1/8T': 1/3, '1/16': .25, '1/16T': 1/6, '1/32': .125
};
const DIVK = Object.keys(DIVS);

/* -----------------------------------------------------------------------------
 * 3.2 · TRANSPORT
 * -----------------------------------------------------------------------------
 * A beat-based timeline, independent of any module.
 *
 *   beat(t) = _b0 + (t - _t0) / beatSec        while playing
 *   beat    = _pos                             while stopped (frozen)
 *
 * EVENTS (subscribe with transport.on(name, fn); returns an unsubscribe fn)
 *   'play'  { time, beat }     transport started; `time` is the audio time that
 *                              corresponds to `beat`
 *   'stop'  { beat, rewind }   stopped (rewind = true if returned to 0)
 *   'seek'  { time, beat }     position jumped while playing or stopped
 *   'tempo' { bpm }            tempo changed
 *
 * MODULE CONTRACT (all optional)
 *   m.locate(beat, time)   phase-lock to `beat`, which happens at audio `time`
 *   m.onStop(rewind)       transport stopped
 *   m.setT()               tempo changed (tempo-synced modules recompute times)
 *
 * Tempo is a single value (no tempo map yet). The anchor is re-based on every
 * tempo change so beatAt() stays continuous; a tempo map can later replace
 * beatAt()/timeAt() without touching any module.
 * --------------------------------------------------------------------------- */
 function createTransport(engine) {
  const START_DELAY = 0.08;            // head start for clean scheduling (s)
  const subs = {};                     // event name -> [callbacks]

  const T = {
    bpm: 124,
    playing: false,
    _pos: 0,                           // beat position while stopped
    _t0: 0,                            // audio time of the anchor
    _b0: 0,                            // beat position of the anchor

    /** Subscribe to an event. Returns an unsubscribe function. */
    on(evt, fn) {
      (subs[evt] = subs[evt] || []).push(fn);
      return () => { subs[evt] = subs[evt].filter(f => f !== fn); };
    },
    /** Fire an event. A throwing listener can never break the others. */
    emit(evt, info) {
      (subs[evt] || []).slice().forEach(fn => {
        try { fn(info); } catch (e) { console.error('[transport]', evt, e); }
      });
    },

    /** Seconds per quarter note. */
    beatSec() { return 60 / this.bpm; },

    /** Transport position in quarter-note beats at audio time t (default: now). */
    beatAt(t = engine.now()) {
      if (!this.playing) return this._pos;
      return this._b0 + Math.max(0, t - this._t0) / this.beatSec();
    },

    /** Audio time at which `beat` occurs (null while stopped). */
    timeAt(beat) {
      return this.playing ? this._t0 + (beat - this._b0) * this.beatSec() : null;
    },

    /** Change tempo, keeping the position continuous. */
    setTempo(bpm) {
      bpm = clamp(+bpm || 120, 20, 300);
      if (bpm === this.bpm) return;
      if (this.playing) {                        // re-anchor at "now"
        const t = engine.now();
        this._b0 = this.beatAt(t);
        this._t0 = t;
      }
      this.bpm = bpm;
      this.emit('tempo', { bpm });
    },

    /** Start (resumes from the stored position unless fromBeat is given).
     *  @param {number} [fromBeat]
     *  @param {number} [delay=START_DELAY]  head start in seconds (offline renders use 0) */
    play(fromBeat, delay = START_DELAY) {
      if (this.playing) return;
      try { const r = engine.ac.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
      if (fromBeat != null) this._pos = Math.max(0, fromBeat);
      this.playing = true;
      this._t0 = engine.now() + delay;
      this._b0 = this._pos;
      this.emit('play', { time: this._t0, beat: this._b0 });
    },

    /** Stop. rewind=true also returns to beat 0. */
    stop(rewind = false) {
      if (this.playing) { this._pos = this.beatAt(); this.playing = false; }
      if (rewind) this._pos = 0;
      this.emit('stop', { beat: this._pos, rewind });
    },

    /** Jump to a beat (works both while playing and stopped). */
    seek(beat) {
      beat = Math.max(0, beat);
      let time = null;
      if (this.playing) {
        time = engine.now() + START_DELAY;
        this._t0 = time; this._b0 = beat;
      } else {
        this._pos = beat;
      }
      this.emit('seek', { time, beat });
    },
        /* ---- loop region (beats) ---------------------------------------------
     * Owned by the song panel. The scheduler calls loopCrossing()/wrapLoop()
     * every tick so the wrap is sample-accurate and seamless.              */
     loop: null,                                   // {start,end} or null
    setLoop(start, end) {
      this.loop = (end > start) ? { start, end } : null;
      this.emit('loopchange', this.loop);
    },
    /** Audio time at which the loop end falls before `until`, else null. */
    loopCrossing(until) {
      if (!this.playing || !this.loop) return null;
      const tEnd = this.timeAt(this.loop.end);
      if (tEnd > until) return null;
      if (tEnd < engine.now() - 0.25) {           // far past the end (loop enabled late / seek)
        this.seek(this.loop.start);
        return null;
      }
      return tEnd;
    },
    /** Re-anchor to the loop start at the exact loop-end time. */
    wrapLoop() {
      const tEnd = this.timeAt(this.loop.end);
      this._b0 = this.loop.start;
      this._t0 = tEnd;
      this.emit('loop', { time: tEnd, beat: this._b0 });
    }
  };
  return T;
}

/** "bar.beat.sixteenth" readout, e.g. 003.2.4 */
function fmtPos(beat) {
  const bar = Math.floor(beat / 4) + 1;
  const b   = Math.floor(beat % 4) + 1;
  const s   = Math.floor((beat % 1) * 4) + 1;
  return String(bar).padStart(3, '0') + '.' + b + '.' + s;
}
