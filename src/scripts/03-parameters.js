/* =============================================================================
 * 4 · PARAMETER SYSTEM
 * -----------------------------------------------------------------------------
 * Every control in a module is an instance of class P. A parameter definition is
 * a plain object:
 *
 *   {
 *     k:      'knob' | 'select' | 'toggle',
 *     id:     'cutoff',            // unique within the module (used when saving)
 *     label:  'Cutoff',
 *     min, max, def,               // knob range + default   (selects use opts/def)
 *     step:   1,                   // optional quantisation
 *     curve:  'lin'|'exp'|'pow2'|'pow3',
 *     unit:   'Hz'|'s'|'%'|'st'|'dB'|'ms'|'ct',
 *     fmt:    v => string,         // optional custom value display
 *     cents:  true,                // modulation is exponential (cents)
 *     nornd:  true,                // excluded from the 🎲 randomise button
 *     onMod:  () => {},            // optional: called when mod cables are added/removed
 *     rnd:    [lo, hi],            // optional safe range for 🎲 (param units)
 *     mod: {                       // omit entirely to make a knob unmodulatable
 *       targets: [AudioParam,...], // audio-rate destinations (optional)
 *       scale:   4800              // param units (or cents) per 1.0 of CV
 *     },
 *     set: v => { ... }            // apply the value to the audio graph
 *   }
 *
 * TWO KINDS OF MODULATION
 *   a) mod.targets present  -> the cable's gain node feeds the AudioParam directly
 *                              (sample accurate, audio rate). set() only writes
 *                              the knob's base value.
 *   b) mod.targets absent   -> the parameter is "control rate": every animation
 *                              frame we read the source CV (via a tap analyser),
 *                              compute base+mod and call set() with the result.
 *                              This is how drum engines, reverb IR size, sequencer
 *                              swing etc. can still be modulated.
 * ==========================================================================*/

/* ------------------------------------------------------- value <-> 0..1 mapping */

/** Parameter value -> normalised 0..1 knob position. */
function p2n(p, v) {
  const { min, max, curve } = p;
  if (curve === 'exp')  return Math.log(Math.max(v, min) / min) / Math.log(max / min);
  if (curve === 'pow2') return Math.sqrt(clamp((v - min) / (max - min), 0, 1));
  if (curve === 'pow3') return Math.cbrt(clamp((v - min) / (max - min), 0, 1));
  return (v - min) / (max - min);
}

/** Normalised 0..1 knob position -> parameter value. */
function n2p(p, n) {
  n = clamp(n, 0, 1);
  const { min, max, curve } = p;
  let v;
  if (curve === 'exp')       v = min * Math.pow(max / min, n);
  else if (curve === 'pow2') v = min + (max - min) * n * n;
  else if (curve === 'pow3') v = min + (max - min) * n * n * n;
  else                       v = min + (max - min) * n;
  if (p.step) v = Math.round(v / p.step) * p.step;
  return clamp(v, min, max);
}

/** Format a parameter value for the little readout under a knob. */
function fmtv(p, v) {
  if (p.fmt) return p.fmt(v);
  const u = p.unit || '';
  if (u === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + 'k'
                                   : (v >= 100 ? v.toFixed(0) : v.toFixed(1));
  if (u === 's')  return v < 1 ? (v * 1000).toFixed(v < .1 ? 1 : 0) + 'm' : v.toFixed(2);
  if (u === '%')  return (v * 100).toFixed(0);
  if (p.step === 1) return (v > 0 ? '+' : '') + v.toFixed(0);
  return Math.abs(v) >= 100 ? v.toFixed(0)
       : (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
}


/* ------------------------------------------------------------------- class P */
class P {
  /**
   * @param {object} m  owning module
   * @param {object} d  parameter definition (see the big comment above)
   */
  constructor(m, d) {
    Object.assign(this, d);
    this.m      = m;
    this.conns  = [];              // modulation cables arriving at this parameter
    this.value  = d.def;           // the knob position (base value, un-modulated)
    this.audioMod = !!(d.mod && d.mod.targets && d.mod.targets.length);

    // exponential curves cannot start at (or below) zero
    if (this.k === 'knob' && this.curve === 'exp' && this.min <= 0) this.min = 0.001;
  }

  /** Sum of (cable depth × live source CV) over all incoming cables. */
  modSum() {
    let s = 0;
    for (const c of this.conns) s += c.amount * (c.from.j.cv || 0);
    return s;
  }

  /** Sum of |depth| — i.e. the widest possible modulation excursion. */
  modRange() {
    let s = 0;
    for (const c of this.conns) s += Math.abs(c.amount);
    return s;
  }

  /** Apply a modulation amount to a base value, honouring the curve type. */
  map(base, sum) {
    if (!sum) return base;
    if (this.modMap) return this.modMap(base, sum);                 // custom mapper
    if (this.cents) {                                               // exponential
      return clamp(base * Math.pow(2, sum * (this.mod.scale || 1200) / 1200),
                   this.min, this.max);
    }
    const scale = (this.mod && this.mod.scale != null) ? this.mod.scale
                                                       : (this.max - this.min) / 2;
    return clamp(base + sum * scale, this.min, this.max);
  }

  /** The value the parameter currently "is", including modulation. */
  effective() { return this.map(this.value, this.modSum()); }

  /** Push the value into the audio graph. */
  apply() {
    const v = this.audioMod ? this.value : this.effective();
    this._live = v;
    this.set(v);
  }

  /**
   * Control-rate update from the scheduler. Skips set() when the modulated value has
   * not moved by more than 0.02 % of the range: an unchanged CV would otherwise write
   * a new automation event (setTargetAtTime) ~45×/s per parameter for nothing.
   */
  applyLive() {
    const v = this.effective(), last = this._live;
    if (v === last) return;
    if (typeof v === 'number' && typeof last === 'number' &&
        Math.abs(v - last) <= Math.abs(this.max - this.min) * 2e-4) return;
    this._live = v;
    this.set(v);
  }

  /**
   * Set the base value from the UI or from a preset.
   * @param {*} v
   * @param {boolean} [silent] skip the inspector refresh (used while loading)
   */
  setValue(v, silent) {
    const old = this.value;
    this.value = (this.k === 'select') ? v : clamp(v, this.min, this.max);
    if (this.step && this.k === 'knob') {
      this.value = Math.round(this.value / this.step) * this.step;
    }
    this.apply();
    this.render();
    if (!silent) {
      this._touch = performance.now();                       // scene automation yields while you hold it
      if (typeof songCapture === 'function') songCapture(this, old);
      if (selMod === this.m) showInsp();
    }
  }

  /** Called whenever cables into this parameter are added/removed. */
  refreshMod() {
    const n = this.conns.length;
    if (this.el) this.el.classList.toggle('modded', n > 0);

    // control-rate parameters need a per-frame update; audio-rate ones don't
    if (n && !this.audioMod) liveParams.add(this);
    else liveParams.delete(this);
    // control-rate: re-apply so removing the last cable restores the knob's own value
    if (!this.audioMod && this.set) this.apply();

    // make sure every source has a CV tap so we can display/compute its value
    for (const c of this.conns) mkTap(c.from.j);
    if (this.onMod) { try { this.onMod(); } catch (e) {} }   // e.g. OSC re-gates its sub branch
    this.render();
  }

  /** Redraw the widget (cheap; called on change and per-frame while modulated). */
  render() {
    if (!this.el) return;

    if (this.k === 'knob') {
      const A0 = -225, A1 = 45;                       // knob sweep, in degrees
      const n = p2n(this, this.value);
      const a = lerp(A0, A1, n);

      // value arc: bipolar knobs grow out from the centre, unipolar from the left
      const from = (this.min < 0 && this.max > 0) ? lerp(A0, A1, p2n(this, 0)) : A0;
      this.arc.setAttribute('d', arcP(20, 20, 14, from, a));

      // pointer line
      const rad = a * Math.PI / 180;
      this.ind.setAttribute('x1', 20 + Math.cos(rad) * 6);
      this.ind.setAttribute('y1', 20 + Math.sin(rad) * 6);
      this.ind.setAttribute('x2', 20 + Math.cos(rad) * 13.5);
      this.ind.setAttribute('y2', 20 + Math.sin(rad) * 13.5);

      // numeric readout shows the MODULATED value, which is what you hear
      this.vl.textContent = fmtv(this, this.effective());

      // outer yellow ring = possible mod range, dot = live modulated position
      const r = this.modRange();
      if (r > 0.001) {
        const hi = p2n(this, this.map(this.value,  r));
        const lo = p2n(this, this.map(this.value, -r));
        this.mod_.setAttribute('d',
          arcP(20, 20, 17.5, lerp(A0, A1, Math.min(lo, hi)), lerp(A0, A1, Math.max(lo, hi))));
        this.mod_.style.display = '';

        const live = p2n(this, this.effective());
        const ar = lerp(A0, A1, live) * Math.PI / 180;
        this.dot.setAttribute('cx', 20 + Math.cos(ar) * 17.5);
        this.dot.setAttribute('cy', 20 + Math.sin(ar) * 17.5);
        this.dot.style.display = '';
      } else {
        this.mod_.style.display = 'none';
        this.dot.style.display  = 'none';
      }

    } else if (this.k === 'select') {
      if (this.el.value !== this.value) this.el.value = this.value;

    } else if (this.k === 'toggle') {
      this.el.classList.toggle('on', !!this.value);
    }
  }
}

/** SVG arc path helper, angles in degrees (0° = 3 o'clock, clockwise). */
function arcP(cx, cy, r, a0, a1) {
  if (Math.abs(a1 - a0) < 0.4) a1 = a0 + 0.4;         // avoid zero-length arcs
  const pt = a => [cx + Math.cos(a * Math.PI / 180) * r,
                   cy + Math.sin(a * Math.PI / 180) * r];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
  const big = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${big} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}


/* ------------------------------------------------------------ widget factories */

/**
 * Build a knob.
 *   drag            = change value          shift+drag = fine
 *   wheel           = change value          dbl-click  = reset to default
 *   alt+drag        = trim newest mod depth right-click = remove newest mod cable
 *   (a cable can also be DROPPED on a knob to modulate it — see startCable)
 */
function knobEl(p) {
  const w = h('div', 'kn');
  w.dataset.param = p.id;
  w.dataset.mod   = p.m.id;
  w.innerHTML = `
    <svg viewBox="0 0 40 40">
      <path class="ktrk" d="${arcP(20, 20, 14, -225, 45)}"/>
      <path class="kmod" style="display:none"/>
      <path class="karc"/>
      <line class="kind"/>
      <circle class="kdot" r="2.1" style="display:none"/>
    </svg>
    <div class="kl">${p.label}</div>
    <div class="kv"></div>
    <div class="hit"></div>`;

  // cache the SVG pieces on the parameter so render() is cheap
  p.el   = w;
  p.arc  = w.querySelector('.karc');
  p.mod_ = w.querySelector('.kmod');
  p.ind  = w.querySelector('.kind');
  p.dot  = w.querySelector('.kdot');
  p.vl   = w.querySelector('.kv');

  w.addEventListener('pointerdown', e => {
    // right-click: drop the most recent modulation cable (disconnect records itself)
    if (e.button === 2) {
      e.stopPropagation();
      if (p.conns.length) disconnect(p.conns[p.conns.length - 1]);
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    // alt+drag: trim the depth of the newest modulation cable (coalesced)
    if (e.altKey && p.conns.length) {
      const c = p.conns[p.conns.length - 1];
      const y0 = e.clientY, v0 = c.amount;
      w.setPointerCapture(e.pointerId);
      const mv = ev => editDepth(c, clamp(v0 - (ev.clientY - y0) / 180, -1, 1));
      const up = () => { w.removeEventListener('pointermove', mv);
                         w.removeEventListener('pointerup', up); };
      w.addEventListener('pointermove', mv);
      w.addEventListener('pointerup', up);
      return;
    }
    // normal drag: one undo step per gesture, recorded on release
    // Incremental: each move adds its own delta at the CURRENT fine/coarse rate, and
    // the unquantised position `n` is tracked separately so stepped knobs still move.
    // Touch: a small dead-zone keeps a tap from nudging the value, the drag is a bit
    // shorter (200 px = full sweep) and a read-out floats above the finger.
    const touch = e.pointerType !== 'mouse';
    let lastY = e.clientY, n = p2n(p, p.value), moved = false;
    const x0 = e.clientX, y0 = e.clientY, t0 = performance.now();
    const before = p.value, span = touch ? 200 : 260;
    w.setPointerCapture(e.pointerId);
    const mv = ev => {
      if (!moved) {
        const ddx = ev.clientX - x0, ddy = ev.clientY - y0;
        if (Math.hypot(ddx, ddy) < (touch ? 6 : 1)) return;
        /* a mostly-horizontal swipe that starts on a knob is the user panning the canvas, not turning it */
        if (touch && Math.abs(ddx) > Math.abs(ddy) * 1.3) {
          w.removeEventListener('pointermove', mv); w.removeEventListener('pointerup', up); w.removeEventListener('pointercancel', up);
          startPanFrom(ev.pointerId, ev.clientX, ev.clientY);
          return;
        }
        moved = true; lastY = ev.clientY;
        if (touch) knobBubble.show(p, ev.clientX, ev.clientY);
        return;
      }
      const fine = ev.shiftKey ? 0.25 : 1;
      const was = n;
      n = clamp(n - (ev.clientY - lastY) / span * fine, 0, 1);
      lastY = ev.clientY;
      p.setValue(n2p(p, n));
      if (touch) {
        knobBubble.show(p, ev.clientX, ev.clientY);
        if ((n === 0 || n === 1) && was !== n) NATIVE.haptic('medium');   // bumped an end stop
      }
    };
    const up = ev => {
      w.removeEventListener('pointermove', mv);
      w.removeEventListener('pointerup', up);
      w.removeEventListener('pointercancel', up);
      knobBubble.hide();
      recParam(p, before, { merge: false });
      /* a tap (no drag): finish an armed cable, or open the precise editor on touch */
      if (!moved && ev.type === 'pointerup' && performance.now() - t0 < 600) {
        if (patchArm.active()) patchArm.finish({ m: p.m, param: p });
        else if (touch || UIM.compact) knobPopover.open(p, w);
      }
    };
    w.addEventListener('pointermove', mv);
    w.addEventListener('pointerup', up);
    w.addEventListener('pointercancel', up);
  });
  w.addEventListener('wheel', e => {
    e.preventDefault(); e.stopPropagation();
    const before = p.value;                          // wheel ticks coalesce by key
    p.setValue(n2p(p, p2n(p, p.value) - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.025)));
    recParam(p, before);
  }, { passive: false });
  w.addEventListener('dblclick', e => {
    e.stopPropagation();
    const before = p.value;
    p.setValue(p.def);
    recParam(p, before, { merge: false });
  });

  return w;
}

/** Build a dropdown for a 'select' parameter. */
function selEl(p) {
  const s = h('select', 'sel2');
  p.opts.forEach(o => {
    const op = h('option');
    op.value = o; op.textContent = o;
    s.appendChild(op);
  });
  s.value = p.def;
  p.el = s;
  s.dataset.param = p.id;  s.dataset.mod = p.m.id;
  s.addEventListener('change', () => {
    const before = p.value;
    p.setValue(s.value);
    recParam(p, before, { merge: false });
  });
  s.addEventListener('pointerdown', e => e.stopPropagation());   // don't drag module
  return s;
}

/** Build an on/off button for a 'toggle' parameter (value is 0 or 1). */
function tgEl(p) {
  const b = h('button', 'tg', p.label);
  p.el = b;
  b.dataset.param = p.id;  b.dataset.mod = p.m.id;
  b.addEventListener('pointerdown', e => e.stopPropagation());
  b.addEventListener('click', () => {
    const before = p.value;
    p.setValue(p.value ? 0 : 1);
    recParam(p, before, { merge: false });
  });
  return b;
}
