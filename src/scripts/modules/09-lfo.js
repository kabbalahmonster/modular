/* ---------------------------------------------------------------------------
 * 11.8 · LFO
 * ---------------------------------------------------------------------------
 * Two engines behind one interface:
 *   * periodic (sine/triangle/saw/square) -> a real OscillatorNode
 *   * random   (s&h / random / drift)     -> a ConstantSource whose value is
 *                                            re-scheduled by m.sched()
 * Changing the waveform rebuilds the oscillator, so any cable patched into the
 * Rate knob is re-pointed with rewireParam().
 *
 * Rate modulation targets osc.detune (cents) => exponential, musical sweeps.
 * Free-run range is 0.002 Hz (≈8 min per cycle) to 200 Hz (audio rate / FM).
 * ------------------------------------------------------------------------- */
DEFS.lfo = {
  name: 'LFO', glyph: '∽', color: '#facc15', w: 226,
  desc: 'low frequency oscillator / random',

  build(m) {
    const { ac: AC, now, setAP, beatSec } = m.ctx;      // engine context: never use globals in modules
    let osc = null;                                   // created by remake()

    const oscGain = m.node(AC.createGain());          // periodic engine level
    const rndCS   = m.node(AC.createConstantSource()); rndCS.offset.value = 0; rndCS.start();
    const rndGain = m.node(AC.createGain()); rndGain.gain.value = 0;   // random engine level
    rndCS.connect(rndGain);

    const smooth = m.node(AC.createBiquadFilter());
    smooth.type = 'lowpass'; smooth.frequency.value = 20000;

    const dep  = m.node(AC.createGain()); dep.gain.value = 1;
    const bias = m.node(AC.createConstantSource()); bias.offset.value = 0; bias.start();
    const out  = m.node(AC.createGain());

    dep.connect(out);
    bias.connect(out);

    /* ---- ROUTING (CPU): only the active engine is connected, and the Smooth
       low-pass is bypassed while it is off, so an idle branch is never rendered. */
    const route = { src: null, smooth: null };
    function reroute(periodic, smoothOn) {
      const src = periodic ? oscGain : rndGain;
      if (route.src === src && route.smooth === smoothOn) return;
      [oscGain, rndGain, smooth].forEach(n => { try { n.disconnect(); } catch (e) {} });
      if (smoothOn) { src.connect(smooth); smooth.connect(dep); } else src.connect(dep);
      route.src = src; route.smooth = smoothOn;
    }
    const smoothOn = () => !!(m.params.sm && (m.params.sm.effective() >= .003 || m.params.sm.conns.length));

    const oj = m.addOut({ id:'out', label:'LFO', kind:'sig', node: out });
    mkTap(oj);                                        // always tapped: mod source

    m.addIn({ id:'trig', label:'Retrig', kind:'trig', onTrig: t => remake(t) });

    const ctx  = m.viz(42);
    const hist = new Float32Array(110);               // scrolling history
    let hp = 0;

    /** Current rate in Hz (free knob or transport division). */
    function rateHz() {
      const s = m.params.sync.value;
      if (s === 'free') return m.params.rate.effective();
      return 1 / (DIVS[s] * beatSec());
    }

    /**
     * A built-in waveform started at phase `ph` (0..1 of a cycle), as a PeriodicWave.
     * Uses the same Fourier series the Web Audio spec uses for the built-in types,
     * rotated by φ: b·sin(k(ωt+φ)) = b·cos(kφ)·sin(kωt) + b·sin(kφ)·cos(kωt).
     */
    function phaseWave(w, ph) {
      const N = 256, re = new Float32Array(N + 1), im = new Float32Array(N + 1), phi = 2 * Math.PI * ph;
      for (let k = 1; k <= N; k++) {
        let b = 0;
        if (w === 'sine')          b = k === 1 ? 1 : 0;
        else if (w === 'square')   b = k % 2 ? 4 / (Math.PI * k) : 0;
        else if (w === 'saw')      b = (k % 2 ? 2 : -2) / (Math.PI * k);
        else if (w === 'triangle') b = k % 2 ? 8 / (Math.PI * Math.PI * k * k) * ((k - 1) / 2 % 2 ? -1 : 1) : 0;
        re[k] = b * Math.sin(k * phi);
        im[k] = b * Math.cos(k * phi);
      }
      return AC.createPeriodicWave(re, im);            // normalised like the built-in types
    }

    /** (Re)build the engine for the selected waveform. Also used as retrigger.
     *  @param {number} [t]      start time (default now)
     *  @param {number} [phase]  start phase 0..1 (used when phase-locking to the transport) */
    function remake(t, phase = 0) {
      const w  = m.params.wave.value;
      const rp = m.params.rate;

      if (['sine', 'triangle', 'saw', 'square'].includes(w)) {
        if (osc) {                                   // old osc plays until the new one starts (no gap)
          const old = osc;
          old.onended = () => { try { old.disconnect(); } catch (e) {} };
          try { old.stop(t || now()); } catch (e) { try { old.disconnect(); } catch (e2) {} }
        }
        osc = AC.createOscillator();
        if (phase > 1e-4 && phase < 1 - 1e-4) osc.setPeriodicWave(phaseWave(w, phase));
        else osc.type = (w === 'saw') ? 'sawtooth' : w;
        osc.frequency.value = rateHz();
        osc.connect(oscGain);
        osc.start(t || now());

        setAP(oscGain.gain, 1, .005);
        reroute(true, smoothOn());
        setAP(rndGain.gain, 0, .005);
        if (rp) rewireParam(rp, [osc.detune]);        // exponential rate mod
      } else {
        if (osc) {
          const old = osc;
          old.onended = () => { try { old.disconnect(); } catch (e) {} };
          try { old.stop(t || now()); } catch (e) { try { old.disconnect(); } catch (e2) {} }
          osc = null;
        }
        setAP(oscGain.gain, 0, .005);
        setAP(rndGain.gain, 1, .005);
        reroute(false, smoothOn());
        if (rp) rewireParam(rp, []);                  // control-rate instead
      }
    }

    const row = h('div', 'row');
    row.appendChild(m.param({
      k:'select', id:'wave', label:'Wave', def:'sine',
      opts:['sine','triangle','saw','square','s&h','random','drift'],
      set: () => { if (m.ready) { remake(); relock(); } }
    }));
    row.appendChild(m.param({
      k:'select', id:'sync', label:'Sync', opts:['free', ...DIVK], def:'free',
      set: () => { if (osc) setAP(osc.frequency, rateHz(), .02); if (m.ready) relock(); }
    }));
    m.ctrls.appendChild(row);

    m.knobs([
      { k:'knob', id:'rate', label:'Rate', min:.002, max:200, def:2, curve:'exp', cents:1,
        mod:{ targets:[], scale:4800 },               // targets filled in by remake()
        fmt: v => (v < 1 ? (1 / v).toFixed(1 / v >= 100 ? 0 : 1) + 's'
                         : v.toFixed(v < 10 ? 2 : 1) + 'Hz'),
        set: v => { if (osc && m.params.sync.value === 'free') setAP(osc.frequency, v, .02); } },

      { k:'knob', id:'dep',  label:'Depth', min:-1, max:1, def:1, curve:'lin',
        mod:{ targets:[dep.gain], scale:1 }, set: v => setAP(dep.gain, v, .01) },

      { k:'knob', id:'bias', label:'Bias',  min:-1, max:1, def:0, curve:'lin',
        mod:{ targets:[bias.offset], scale:1 }, set: v => setAP(bias.offset, v, .01) },

      { k:'knob', id:'sm',   label:'Smooth', min:0, max:1, def:0, curve:'pow2', unit:'%',
        mod:{ scale:.5 },
        onMod: () => reroute(route.src === oscGain, smoothOn()),
        set: v => { setAP(smooth.frequency, v < .003 ? 20000 : lerp(40, .4, Math.pow(v, .5)), .02);
                    if (route.src) reroute(route.src === oscGain, smoothOn()); } }
    ]);

    m.ready = 1;            // guard so the Wave selector doesn't remake too early
    remake();

    /* ---- tempo sync ----
       setT: follow BPM changes.  locate: on play/seek/loop, restart the periodic
       oscillator at the phase the transport position implies, so synced LFOs are
       bar-aligned (a 1/1 LFO always starts its cycle on the downbeat). */
    m.setT = () => { if (osc && m.params.sync.value !== 'free') setAP(osc.frequency, rateHz(), .02); };
    m.locate = (beat, time) => {
      const s = m.params.sync.value;
      if (s === 'free' || !osc) return;
      const L = DIVS[s];
      remake(time, (((beat % L) + L) % L) / L);
    };
    /** Re-lock after the Sync/Wave selection changes while the transport runs. */
    function relock() {
      const T = m.ctx.transport;
      if (!T.playing) return;
      const t = now() + .02;
      m.locate(T.beatAt(t), t);
    }

    /* ---- random engines: schedule the next step(s) ---- */
    let nxt = 0;
    m.sched = (t, ahead) => {
      if (osc) return;                                 // periodic engine: nothing to do
      const w  = m.params.wave.value;
      const hz = Math.max(.002, rateHz());
      if (!nxt || nxt < t) nxt = t + .01;

      while (nxt < ahead) {
        const v = rnd(1, -1);
        if (w === 's&h')          rndCS.offset.setValueAtTime(v, nxt);              // steps
        else if (w === 'random')  rndCS.offset.linearRampToValueAtTime(v, nxt + 1 / hz); // ramps
        else                      rndCS.offset.setTargetAtTime(v, nxt, 1 / hz * .6);     // drift
        nxt += 1 / hz;
      }
    };

    /* ---- visualiser: scrolling history of the actual output ---- */
    m.draw = () => {
      hist[hp] = oj.cv || 0;
      hp = (hp + 1) % hist.length;

      const W = ctx.canvas.W, H = ctx.canvas.H;
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,.08)';
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < hist.length; i++) {
        const v = hist[(hp + i) % hist.length];
        const x = i / hist.length * W;
        const y = H / 2 - clamp(v, -1.3, 1.3) * H * .44;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = m.def.color; ctx.lineWidth = 1.6;
      ctx.shadowColor = m.def.color; ctx.shadowBlur = 7;
      ctx.stroke(); ctx.shadowBlur = 0;

      const lv = clamp(oj.cv || 0, -1.3, 1.3);
      ctx.fillStyle = m.def.color;
      ctx.beginPath(); ctx.arc(W - 3, H / 2 - lv * H * .44, 2.6, 0, 7); ctx.fill();
    };

    m.free = () => { if (osc) { try { osc.stop(); } catch (e) {} try { osc.disconnect(); } catch (e) {} osc = null; } };
  }
};
