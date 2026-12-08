/* ---------------------------------------------------------------------------
 * 11.1b · POLY — 8-voice polyphonic synth
 * ---------------------------------------------------------------------------
 *   per voice:  osc1 ─┐
 *               osc2 ─ g2 ─┴─ mix ─ lowpass ─ amp ─┐
 *                                                  ├─ out (Level)
 *   Notes in ──► noteOn/noteOff ──► allocate a voice (BLOCK: VOICE ALLOCATION)
 *
 *   One ADSR drives BOTH the amp and the filter (EnvAmt = filter sweep in cents).
 * ------------------------------------------------------------------------- */
 DEFS.poly = {
  name: 'POLY', glyph: '♛', color: '#e879f9', w: 262,
  desc: 'polyphonic synth · 8 voices · filter + ADSR per voice',
  build(m) {
    const { ac: AC, now, setAP, waves: WT } = m.ctx;      // engine context: never use globals in modules

    /* ===== BLOCK: SETTINGS (mirror of the knobs, read at note time) ===== */
    const NV = 8;                                   // physical voices
    const S = { cut: 1800, q: 1, amt: 2400, trk: .4, a: .01, d: .3, s: .6, r: .35,
                det: 7, fine: 0, mix2: .5, gl: 0, vel: .6, nv: 8 };

    /* ===== BLOCK: AUDIO GRAPH ===== */
    const out = m.node(AC.createGain());
    const vs = [];
    for (let i = 0; i < NV; i++) {
      const o1  = m.node(AC.createOscillator());
      const o2  = m.node(AC.createOscillator());
      const g2  = m.node(AC.createGain());          // osc2 level
      const mix = m.node(AC.createGain());
      const f   = m.node(AC.createBiquadFilter()); f.type = 'lowpass';
      const amp = m.node(AC.createGain());         amp.gain.value = 0;
      o1.connect(mix); o2.connect(g2); g2.connect(mix);
      mix.connect(f); f.connect(amp);        // amp → out only while the voice sounds (see PARKING)
      o1.start(); o2.start();
      vs.push({ o1, o2, g2, f, amp, live: false, parkAt: 0,
                note: 60, t0: 0, held: false, busyUntil: 0, env: null, fenv: null, rel: null });
    }

    /* ===== BLOCK: ENVELOPE MATH ===== */
    /** Envelope value at time tq. e = {t:start, a:attack, d:decay, P:peak, S:sustain level} */
    const level = (e, tq) => {
      if (tq <= e.t) return 0;
      if (tq < e.t + e.a) return e.P * (tq - e.t) / e.a;                      // linear attack
      return e.S + (e.P - e.S) * Math.exp(-(tq - e.t - e.a) / Math.max(.001, e.d / 4)); // decay → sustain
    };
    /** Program an AudioParam with attack → decay → sustain starting at t. */
    function startEnv(p, t, peak) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(0, t);
      p.linearRampToValueAtTime(peak, t + S.a);
      p.setTargetAtTime(peak * S.s, t + S.a, Math.max(.001, S.d / 4));
    }
    /** Start the release at tr from the TRUE current level. */
    function releaseEnv(p, e, tr) {
      p.cancelScheduledValues(tr);
      p.setValueAtTime(level(e, tr), tr);
      p.setTargetAtTime(0, tr, Math.max(.001, S.r / 4));
    }
    function release(v, tr) {
      releaseEnv(v.amp.gain, v.env, tr);
      releaseEnv(v.f.detune, v.fenv, tr);
      v.rel = { t: tr, L: level(v.env, tr), r: S.r };
      v.held = false;
      v.busyUntil = tr + S.r * 1.25 + .02;
      v.parkAt    = tr + S.r * 2 + .05;          // tail is < -70 dB by then
    }

    /* ===== BLOCK: PITCH + FILTER HELPERS ===== */
    const cutFor = note => clamp(S.cut * Math.pow(2, (note - 60) / 12 * S.trk), 20, 19000);
    const applyCut   = () => vs.forEach(v => setAP(v.f.frequency, cutFor(v.note), .02));
    const applyPitch = () => vs.forEach(v => {
      setAP(v.o1.detune, S.fine, .01);
      setAP(v.o2.detune, S.fine + S.det, .01);
    });
    const setWave = w => vs.forEach(v => [v.o1, v.o2].forEach(o => {
      if (['sine', 'triangle', 'square'].includes(w)) o.type = w;
      else if (w === 'saw') o.type = 'sawtooth';
      else if (WT[w]) o.setPeriodicWave(WT[w]);
    }));

    /* ===== BLOCK: VOICE ALLOCATION ===== */
    function pick(t) {
      let best = null;                                            // 1) idle voice, oldest release first
      for (let i = 0; i < S.nv; i++) {
        const v = vs[i];
        if (v.busyUntil <= t && (!best || v.busyUntil < best.busyUntil)) best = v;
      }
      if (best) return { v: best, stolen: false };
      const cand = vs.slice(0, S.nv)                              // 2) steal: releasing first, then oldest
        .sort((a, b) => (a.held - b.held) || (a.t0 - b.t0))[0];
      return { v: cand, stolen: true };
    }

    /* ===== BLOCK: NOTE ON / OFF ===== */
    function noteOn(t, vel, dur, note) {
      if (note == null || !isFinite(note)) note = 60;
      const { v, stolen } = pick(t);
      wake(v);
      let ts = t;
      if (stolen) {                                               // quick fade, then restart
        v.amp.gain.cancelScheduledValues(t);
        v.amp.gain.setTargetAtTime(0, t, .002);
        ts = t + .012;
      }
      const vf = (1 - S.vel) + S.vel * clamp(vel, 0, 1.3);        // velocity sensitivity
      const P  = .3 * vf;                                         // per-voice peak (8-voice headroom)
      v.note = note; v.t0 = ts; v.held = dur == null; v.rel = null;
      v.env  = { t: ts, a: S.a, d: S.d, P, S: P * S.s };
      v.fenv = { t: ts, a: S.a, d: S.d, P: S.amt * vf, S: S.amt * vf * S.s };
      const f = mtof(note);
      [v.o1, v.o2].forEach(o => {
        o.frequency.cancelScheduledValues(ts);
        if (S.nv === 1 && S.gl > .001) o.frequency.setTargetAtTime(f, ts, S.gl / 3);   // mono glide
        else                            o.frequency.setValueAtTime(f, ts);
      });
      v.f.frequency.cancelScheduledValues(ts);
      v.f.frequency.setValueAtTime(cutFor(note), ts);
      startEnv(v.amp.gain, ts, P);
      startEnv(v.f.detune, ts, v.fenv.P);
      v.busyUntil = Infinity;                                     // until released
      v.parkAt    = Infinity;
      if (dur != null) release(v, Math.max(ts + .01, t + dur));   // timed note releases itself
    }
    function noteOff(t, note) {
      let best = null;
      for (const v of vs) if (v.held && v.note === note && (!best || v.t0 < best.t0)) best = v;
      if (best) release(best, Math.max(t, best.t0 + .01));
    }

    /* ===== BLOCK: VOICE PARKING (CPU) =====
       Web Audio renders every node that is pulled by the destination, even when its
       gain is 0. A silent voice is therefore disconnected from `out`: its oscillators
       and filter are no longer pulled and cost nothing. wake() reconnects it at note
       time (amp gain is 0 then, so there is no click); the scheduler tick parks voices
       whose release tail has fully decayed. Idle POLY cost: ~7 % of a core → ~0. */
    function wake(v) { if (!v.live) { v.amp.connect(out); v.live = true; } }
    function park(v) { if (v.live) { try { v.amp.disconnect(out); } catch (e) {} v.live = false; } }
    m.sched = t => { for (const v of vs) if (v.live && !v.held && t > v.parkAt) park(v); };
    m.liveVoices = () => vs.reduce((a, v) => a + (v.live ? 1 : 0), 0);
    m.cancelAfter = t => {                                        // transport stop / seek
      for (const v of vs) if (v.t0 > t && v.busyUntil !== 0) {   // note scheduled but not started yet
        v.amp.gain.cancelScheduledValues(t); v.amp.gain.setValueAtTime(0, t);
        v.held = false; v.busyUntil = 0; v.parkAt = t; v.env = null;
      }
    };

    /* ===== BLOCK: JACKS ===== */
    m.addIn({ id: 'notes', label: 'Notes', kind: 'trig', onTrig: noteOn, onRel: noteOff });
    m.addOut({ id: 'out', label: 'Out', kind: 'sig', node: out });

    /* ===== BLOCK: CONTROLS ===== */
    const ctx = m.viz(40);
    const row = h('div', 'row');
    row.appendChild(m.param({
      k: 'select', id: 'wave', label: 'Wave', def: 'saw',
      opts: ['saw', 'square', 'triangle', 'sine', 'organ', 'glass', 'vocal', 'digi'],
      set: setWave
    }));
    m.ctrls.appendChild(row);
    m.knobs([   // filter
      { k:'knob', id:'cut', label:'Cutoff', min:20, max:19000, def:1800, curve:'exp', unit:'Hz', cents:1,
        mod:{ targets: vs.map(v => v.f.detune), scale: 4800 },
        set: v => { S.cut = v; applyCut(); } },
      { k:'knob', id:'q', label:'Reso', min:.1, max:20, def:1, curve:'pow2',
        mod:{ targets: vs.map(v => v.f.Q), scale: 8 },
        set: v => { S.q = v; vs.forEach(x => setAP(x.f.Q, v, .02)); } },
      { k:'knob', id:'amt', label:'EnvAmt', min:-4800, max:4800, def:2400, curve:'lin',
        fmt: v => v.toFixed(0) + '¢', set: v => { S.amt = v; } },
      { k:'knob', id:'trk', label:'KeyTrk', min:0, max:1, def:.4, curve:'lin', unit:'%',
        set: v => { S.trk = v; applyCut(); } }
    ]);
    m.knobs([   // ADSR (amp + filter)
      { k:'knob', id:'a', label:'Attack',  min:.001, max:6, def:.01, curve:'exp', unit:'s', set: v => { S.a = v; } },
      { k:'knob', id:'d', label:'Decay',   min:.005, max:6, def:.3,  curve:'exp', unit:'s', set: v => { S.d = v; } },
      { k:'knob', id:'s', label:'Sustain', min:0,    max:1, def:.6,  curve:'lin', unit:'%', set: v => { S.s = v; } },
      { k:'knob', id:'r', label:'Release', min:.005, max:8, def:.35, curve:'exp', unit:'s', set: v => { S.r = v; } }
    ]);
    m.knobs([   // oscillators + output
      { k:'knob', id:'fine', label:'Pitch', min:-1200, max:1200, def:0, curve:'lin', unit:'ct',
        fmt: v => v.toFixed(0) + '¢',
        mod:{ targets: [...vs.map(v => v.o1.detune), ...vs.map(v => v.o2.detune)], scale: 4800 },
        set: v => { S.fine = v; applyPitch(); } },
      { k:'knob', id:'det', label:'Detune', min:0, max:100, def:7, curve:'lin', unit:'ct',
        fmt: v => v.toFixed(0) + '¢',
        mod:{ targets: vs.map(v => v.o2.detune), scale: 50 },
        set: v => { S.det = v; applyPitch(); } },
      { k:'knob', id:'mix2', label:'Osc2', min:0, max:1, def:.5, curve:'lin', unit:'%',
        mod:{ targets: vs.map(v => v.g2.gain), scale: .5 },
        set: v => { S.mix2 = v; vs.forEach(x => setAP(x.g2.gain, v, .02)); } },
      { k:'knob', id:'lvl', label:'Level', min:0, max:1.4, def:.8, curve:'pow2',
        mod:{ targets: [out.gain], scale: 1 }, set: v => setAP(out.gain, v, .02) }
    ]);
    m.knobs([
      { k:'knob', id:'nv', label:'Voices', min:1, max:8, def:8, step:1, curve:'lin', nornd:1,
        fmt: v => v.toFixed(0),
        set: v => { S.nv = Math.round(v);
                    for (let i = S.nv; i < NV; i++) if (vs[i].held) release(vs[i], now() + .01); } },
      { k:'knob', id:'gl', label:'Glide', min:0, max:.5, def:0, curve:'pow2', unit:'s',
        set: v => { S.gl = v; } },                                  // only when Voices = 1
      { k:'knob', id:'vel', label:'VelSens', min:0, max:1, def:.6, curve:'lin', unit:'%',
        set: v => { S.vel = v; } }
    ]);
    const pad = h('button', 'pad', 'play chord');
    pad.addEventListener('pointerdown', e => {
      e.stopPropagation(); AC.resume();
      const t = now() + .01;
      [60, 64, 67, 71].forEach(n => noteOn(t, .9, .9, n));
      pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 120);
    });
    m.ctrls.appendChild(pad);

    /* ===== BLOCK: VISUALISER (one bar per voice, height = envelope level) ===== */
    const voiceLevel = (v, t) => {
      if (!v.env) return 0;
      if (v.rel && t >= v.rel.t) return v.rel.L * Math.exp(-(t - v.rel.t) / Math.max(.001, v.rel.r / 4));
      return level(v.env, t);
    };
    m.draw = () => {
      const W = ctx.canvas.W, H = ctx.canvas.H, t = now(), bw = W / NV;
      ctx.clearRect(0, 0, W, H);
      ctx.font = '7.5px ui-monospace,monospace';
      vs.forEach((v, i) => {
        const a = clamp(voiceLevel(v, t) / .3, 0, 1);
        ctx.fillStyle = i < S.nv ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.02)';
        ctx.fillRect(i * bw + 1, 0, bw - 2, H);
        ctx.fillStyle = m.def.color; ctx.globalAlpha = .25 + a * .75;
        ctx.fillRect(i * bw + 1, H - a * H, bw - 2, a * H);
        ctx.globalAlpha = 1;
        if (a > .03) { ctx.fillStyle = '#fff'; ctx.fillText(noteName(v.note), i * bw + 3, 9); }
      });
    };
  }
};
