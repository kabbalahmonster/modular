/* ---------------------------------------------------------------------------
 * 11.9 · SEQUENCER v2  (8 patterns · song-aware · recordable · note-carrying gate)
 * ---------------------------------------------------------------------------
 * STEP OBJECT   { on, note(0..24), vel, gate, prob, ratch(1..4), slide(0|1) }
 * STATE         st.banks[8][32 steps]   st.bank (view/edit pattern)   st.steps = banks[bank]
 * OUTPUTS       Gate (trig, carries note) · Pitch (CV, semitones/48) · Vel (CV)
 * ------------------------------------------------------------------------- */
 const SEQ_BANKS = 8;
const SEQ_MODES = ['on', 'pitch', 'vel', 'gate', 'prob', 'ratch', 'slide'];
const SEQ_CLIP  = { data: null };               // shared pattern clipboard (copy/paste buttons)
const seqDefaultSteps = () => Array.from({ length: 32 }, (_, i) =>
  ({ on: i % 4 === 0, note: 0, vel: .85, gate: .5, prob: 1, ratch: 1, slide: 0 }));
/* ===== BLOCK: SHARE-LINK CODEC FOR ONE PATTERN (columnar, see SECTION 15.5) ===== */
function seqPackSteps(S) {
  const bits = f => S.reduce((a, s, i) => a | (f(s) ? (1 << i) : 0), 0) >>> 0;
  const col = (key, def) => {
    const a = S.map(s => Math.round(s[key] * 100));
    return a.every(x => x === Math.round(def * 100)) ? undefined : a;
  };
  const str = (key, def, radix) => {
    const a = S.map(s => Math.round(s[key]));
    return a.every(x => x === def) ? undefined : a.map(x => x.toString(radix)).join('');
  };
  return { o: bits(s => s.on), s: bits(s => s.slide) || undefined,
           n: str('note', 0, 36), v: col('vel', .85), g: col('gate', .5), p: col('prob', 1),
           r: str('ratch', 1, 10) };
}
function seqUnpackSteps(p) {
  return Array.from({ length: 32 }, (_, i) => ({
    on:    ((p.o >>> i) & 1) === 1,
    note:  typeof p.n === 'string' ? parseInt(p.n[i] || '0', 36) : 0,
    vel:   Array.isArray(p.v) ? p.v[i] / 100 : .85,
    gate:  Array.isArray(p.g) ? p.g[i] / 100 : .5,
    prob:  Array.isArray(p.p) ? p.p[i] / 100 : 1,
    ratch: typeof p.r === 'string' ? (+p.r[i] || 1) : 1,
    slide: (p.s >>> i) & 1
  }));
}
DEFS.seq = {
  name: 'SEQ', glyph: '▤', color: '#fb7185', w: 470,
  desc: 'step sequencer — 8 patterns, pitch CV, gate, velocity',
  build(m) {
    const { ac: AC, now, beatSec, transport } = m.ctx;      // engine context: never use globals in modules

    /* ===== BLOCK: OUTPUTS + STATE ===== */
    const cvP = m.node(AC.createConstantSource()); cvP.offset.value = 0; cvP.start();
    const cvV = m.node(AC.createConstantSource()); cvV.offset.value = 0; cvV.start();
    const jg = m.addOut({ id:'gate',  label:'Gate',  kind:'trig' });
    const jp = m.addOut({ id:'pitch', label:'Pitch', kind:'sig', node: cvP }); mkTap(jp);
    const jv = m.addOut({ id:'vel',   label:'Vel',   kind:'sig', node: cvV }); mkTap(jv);
    const st = m.state;
    m.addIn({ id:'rst', label:'Reset', kind:'trig', onTrig: () => { st.step = 0; st.dirv = 1; } });
    st.banks   = Array.from({ length: SEQ_BANKS }, seqDefaultSteps);
    st.bank    = 0;                   // pattern being viewed / edited / played
    st.steps   = st.banks[0];         // alias of the current bank (presets write into this)
    st.pending = null;                // queued pattern switch (applied at loop start)
    st.step = 0; st.nextT = null; st.dirv = 1;     // null = not yet located (0 is a valid offline time)
    st.abs = 0;                       // absolute step-grid counter since bar 1 → swing parity
    st.q = [];                        // {t,i,b} queue so the playhead matches what you hear
    st.hist = [];                     // last few fired steps {t,i,dur} → live-record quantising
    st.mode = 'on'; st.play = -1;
    st.rec = false; st.recPos = 0;    // record arm + step-record cursor
    const ctx = m.viz(132), cnv = ctx.canvas;

    /* ===== BLOCK: PATTERN BANK HELPERS (also used by save/load/undo/share) ===== */
    const FIELDS = ['on', 'note', 'vel', 'gate', 'prob', 'ratch', 'slide'];
    m.isDefaultBank = b => JSON.stringify(b) === JSON.stringify(seqDefaultSteps());
    m.fillBank = (dst, src) => {                  // validated copy (never trusts the source)
      if (!Array.isArray(src)) return;
      src.slice(0, 32).forEach((x, i) => {
        const t = dst[i];
        if (!t || !x || typeof x !== 'object') return;
        FIELDS.forEach(k => {
          if (!(k in x)) return;
          if (k === 'on') t.on = !!x.on;
          else if (Number.isFinite(+x[k])) t[k] = +x[k];
        });
      });
    };
    m.resetBank = dst => { const f = seqDefaultSteps(); dst.forEach((s, i) => Object.assign(s, f[i])); };
    m.setBank = i => {
      st.bank = clamp(i | 0, 0, SEQ_BANKS - 1);
      st.steps = st.banks[st.bank];
      st.pending = null;
      refreshUI();
    };

    /* ===== BLOCK: LANE SELECTOR ===== */
    const mr = h('div', 'row');
    SEQ_MODES.forEach(md => {
      const b = h('button', 'tg', md);
      b.dataset.md = md;
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = () => { st.mode = md; refreshUI(); };
      mr.appendChild(b);
    });
    m.ctrls.appendChild(mr);

    /* ===== BLOCK: PATTERN SELECTOR (A–H) ===== */
    const bankRow = h('div', 'row');
    const bankBtns = [];
    for (let i = 0; i < SEQ_BANKS; i++) {
      const b = h('button', 'tg bk', 'ABCDEFGH'[i]);
      b.title = 'pattern ' + 'ABCDEFGH'[i] + ' — click: switch (at loop end while playing) · Shift+click: switch now';
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = e => switchBank(i, e.shiftKey);
      bankRow.appendChild(b); bankBtns.push(b);
    }
    m.ctrls.appendChild(bankRow);
    /** Queue (while playing, no song) or apply a pattern switch. */
    function switchBank(i, immediate) {
      if (i === st.bank && st.pending == null) return;
      if (immediate || !transport.playing || song.on) { m.setBank(i); return; }
      st.pending = (i === st.bank) ? null : i;
      refreshUI();
    }
    /** Sync lane/pattern/record button highlights with state. */
    function refreshUI() {
      mr.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.md === st.mode));
      bankBtns.forEach((b, i) => {
        b.classList.toggle('on', i === st.bank);
        b.classList.toggle('has', !m.isDefaultBank(st.banks[i]));
        b.classList.toggle('pend', i === st.pending);
      });
      if (recBtn) recBtn.classList.toggle('on', !!st.rec);
    }
    m.refreshUI = refreshUI;

    /* ===== BLOCK: PATTERN TOOLS ===== */
    const tools = h('div', 'row');
    [['rnd','randomise pitches'], ['euc','euclidean fill'], ['clr','clear pattern'],
     ['◀','rotate left'], ['▶','rotate right'], ['inv','invert pitches'],
     ['copy','copy this pattern'], ['paste','paste over this pattern']]
    .forEach(([t, title]) => {
      const b = h('button', 'tg', t);
      b.title = title;
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = () => {
        const ed = stateEditor(m);                                 // undo snapshot
        const L = Math.round(m.params.len.value);
        if (t === 'copy') { SEQ_CLIP.data = JSON.parse(JSON.stringify(st.steps)); toast('pattern copied'); return; }
        if (t === 'paste') { if (!SEQ_CLIP.data) return toast('copy a pattern first'); m.fillBank(st.steps, SEQ_CLIP.data); }
        if (t === 'rnd') {
          for (let i = 0; i < L; i++) {
            st.steps[i].note = (Math.random() * 25) | 0;
            st.steps[i].on   = Math.random() < .72;
            st.steps[i].vel  = rnd(1, .5);
          }
        }
        if (t === 'euc') {
          const k = Math.max(1, Math.round(L * rnd(.6, .25)));
          for (let i = 0; i < L; i++) st.steps[i].on = ((i * k) % L) < k;
        }
        if (t === 'clr') m.resetBank(st.steps);
        if (t === '◀') { const a = st.steps.slice(0, L); a.push(a.shift());
                         for (let i = 0; i < L; i++) st.steps[i] = a[i]; }
        if (t === '▶') { const a = st.steps.slice(0, L); a.unshift(a.pop());
                         for (let i = 0; i < L; i++) st.steps[i] = a[i]; }
        if (t === 'inv') for (let i = 0; i < L; i++) st.steps[i].note = 24 - st.steps[i].note;
        ed.commit('pattern ' + title);
        refreshUI();
      };
      tools.appendChild(b);
    });
    /* record arm (see BLOCK: RECORDING) */
    const recBtn = h('button', 'tg', '● rec');
    recBtn.title = 'record notes from KEYS / MIDI / piano keys. Stopped = step-record, playing = live-record';
    recBtn.addEventListener('pointerdown', e => e.stopPropagation());
    recBtn.onclick = () => { st.rec = !st.rec; st.recPos = 0; refreshUI(); };
    tools.appendChild(recBtn);
    m.ctrls.appendChild(tools);

    /* ===== BLOCK: SELECTS + KNOBS ===== */
    const r2 = h('div', 'row');
    r2.appendChild(m.param({ k:'select', id:'div',   label:'Div',   opts:DIVK, def:'1/16', set:()=>{} }));
    r2.appendChild(m.param({ k:'select', id:'dir',   label:'Dir',   def:'fwd',
                             opts:['fwd','rev','pingpong','random','brownian'], set:()=>{} }));
    r2.appendChild(m.param({ k:'select', id:'scale', label:'Scale', opts:Object.keys(SCALES),
                             def:'PentMin', set:()=>{} }));
    r2.appendChild(m.param({ k:'select', id:'root',  label:'Root',  opts:NOTE, def:'C', set:()=>{} }));
    m.ctrls.appendChild(r2);
    m.knobs([
      { k:'knob', id:'len',   label:'Steps',  min:1,    max:32, def:16, step:1, curve:'lin', mod:{scale:16}, nornd:1, set:()=>{} },
      { k:'knob', id:'swing', label:'Swing',  min:0,    max:.7, def:0,  curve:'lin', unit:'%', mod:{scale:.35}, set:()=>{} },
      { k:'knob', id:'oct',   label:'Oct',    min:-3,   max:3,  def:0,  step:1, curve:'lin', mod:{scale:3},  nornd:1, set:()=>{} },
      { k:'knob', id:'trans', label:'Transp', min:-12,  max:12, def:0,  step:1, curve:'lin', unit:'st', mod:{scale:12}, set:()=>{} },
      { k:'knob', id:'hum',   label:'Human',  min:0,    max:1,  def:0,  curve:'lin', unit:'%', mod:{scale:.5}, set:()=>{} },
      { k:'knob', id:'glide', label:'Glide',  min:.005, max:.4, def:.06, curve:'exp', unit:'s', mod:{scale:.2}, set:()=>{} },
      { k:'knob', id:'gdef',  label:'Gate×',  min:.1,   max:2,  def:1,  curve:'lin', mod:{scale:1}, set:()=>{} }
    ]);

    /* ===== BLOCK: GRID EDITING ===== */
    const PADX = 4, TOP = 4;
    function geo() {
      const L = Math.round(m.params.len.value);
      return { L, sw: (cnv.W - PADX * 2) / L, gh: cnv.H - 16 };
    }
    let paintOn = true;                                   // 'on' lane: the FIRST step touched decides paint vs erase for the whole drag
    function edit(e, first) {
      const r = cnv.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width  * cnv.W;
      const y = (e.clientY - r.top)  / r.height * cnv.H;
      const { L, sw, gh } = geo();
      const i = clamp(Math.floor((x - PADX) / sw), 0, L - 1);
      const s = st.steps[i];
      const v = clamp(1 - (y - TOP) / gh, 0, 1);
      if (e.shiftKey) { s.on = false; return; }
      switch (st.mode) {
        case 'on':    if (first) paintOn = s.on = !s.on; else s.on = paintOn; break;
        case 'pitch': s.note  = Math.round(v * 24);  s.on = true; break;
        case 'vel':   s.vel   = v;                   s.on = true; break;
        case 'gate':  s.gate  = clamp(v, .03, 1);    s.on = true; break;
        case 'prob':  s.prob  = v;                   s.on = true; break;
        case 'ratch': s.ratch = 1 + Math.round(v * 3); s.on = true; break;
        case 'slide': s.slide = v > .5 ? 1 : 0; break;
      }
    }
    cnv.addEventListener('pointerdown', e => {
      e.stopPropagation();
      select(m);
      cnv.setPointerCapture(e.pointerId);
      const ed = stateEditor(m);                                   // one undo step per drag
      edit(e, true);
      const mv = ev => edit(ev, false);
      const up = () => {
        cnv.removeEventListener('pointermove', mv);
        cnv.removeEventListener('pointerup', up);
        ed.commit('edit steps');
        refreshUI();
      };
      cnv.addEventListener('pointermove', mv);
      cnv.addEventListener('pointerup', up);
    });

    /* ===== BLOCK: CLOCK ===== */
    /** Length of grid step `g` (absolute step count). Swing lengthens even grid steps
        and shortens odd ones, so the long/short feel is tied to the beat grid and
        stays put with odd pattern lengths or non-forward directions. */
    function stepDur(g) {
      const b  = DIVS[m.params.div.value] * beatSec();
      const sw = m.params.swing.effective();
      return b * (g % 2 === 0 ? 1 + sw : 1 - sw);
    }
    m.stepDur = stepDur;
    /** Phase-lock to the transport (SECTION 3.2). Forward playback derives the step from the beat. */
    m.locate = (beat, t) => {
      const L = Math.round(m.params.len.value);
      const dir = m.params.dir.value;
      st.q = st.q.filter(e => e.t < t);            // drop stale future entries, keep what's still audible
      st.dirv = 1;
      if (dir === 'fwd' && beat > 0) {
        const stepBeats = DIVS[m.params.div.value];
        const pos = beat / stepBeats;
        const idx = Math.ceil(pos - 1e-6);
        st.step  = idx % L;
        st.abs   = idx;
        const sw = (idx % 2) ? m.params.swing.effective() * stepBeats * beatSec() : 0;   // odd grid steps are swung late
        st.nextT = t + (idx - pos) * stepBeats * beatSec() + sw;
      } else {
        st.step  = (dir === 'rev') ? L - 1 : 0;
        st.abs   = Math.max(0, Math.ceil(beat / DIVS[m.params.div.value] - 1e-6));
        st.nextT = t;
      }
    };
    m.reset = t => m.locate(0, t);
    m.cancelAfter = tc => {
      st.q = st.q.filter(e => e.t <= tc);
      [cvP.offset, cvV.offset].forEach(p => m.ctx.cah(p, tc));
    };
    m.sched = (t, ahead) => {
      drainQ();
      if (!transport.playing) return;
      if (st.nextT == null || st.nextT < t - 1) st.nextT = t + .02;
      while (st.nextT < ahead) {
        fire(st.nextT);
        st.nextT += stepDur(st.abs);
        st.abs++;
        adv();
      }
    };
    function adv() {
      const L = Math.round(m.params.len.value);
      const d = m.params.dir.value;
      if (d === 'fwd')            st.step = (st.step + 1) % L;
      else if (d === 'rev')       st.step = (st.step - 1 + L) % L;
      else if (d === 'pingpong') {
        st.step += st.dirv;
        if (st.step >= L - 1) { st.step = L - 1; st.dirv = -1; }
        if (st.step <= 0)     { st.step = 0;     st.dirv =  1; }
      }
      else if (d === 'random')    st.step = (Math.random() * L) | 0;
      else /* brownian */         st.step = clamp(
        st.step + (Math.random() < .5 ? -1 : 1) * (1 + ((Math.random() * 2) | 0)), 0, L - 1);
    }
    /** Emit one step at audio time t. */
    function fire(t) {
      const L = Math.round(m.params.len.value), dir = m.params.dir.value;
      const i = st.step;
      /* 1 · queued pattern switch applies when the pattern (re)starts */
      const atStart = (dir === 'rev') ? i === L - 1 : (dir === 'random' || dir === 'brownian' || i === 0);
      if (st.pending != null && atStart) m.setBank(st.pending);
      /* 2 · song clip overrides the pattern: null = no song control, -1 = silent gap */
      const bt = transport.beatAt(t);
      const sb = song.bankFor(m.id, bt);
      const bank = (sb != null) ? sb : st.bank;
      st.q.push({ t, i, b: (sb != null) ? sb : -2 });
      st.hist.push({ t, i, dur: stepDur(st.abs) });
      if (st.hist.length > 8) st.hist.shift();
      if (bank < 0) return;
      /* 3 · scene fill: a snare roll replaces the pattern in the scene's last bar */
      const roll = song.rollFor(m.id, bt);
      let s;
      if (roll) {
        if (!roll.on) return;
        const base = st.banks[bank].find(x => x.on) || st.banks[bank][i];
        s = { on: true, note: base.note, vel: roll.vel, gate: .4, prob: 1, ratch: roll.ratch, slide: 0 };
      } else s = st.banks[bank][i];
      if (!s || !s.on) return;
      if (Math.random() > s.prob) return;
      const sc   = SCALES[m.params.scale.value];
      const root = NOTE.indexOf(m.params.root.value);
      const n = quantN(s.note + root, sc, root)
              + Math.round(m.params.trans.effective())
              + Math.round(m.params.oct.effective()) * 12;
      const hum = m.params.hum.effective();
      const vel = clamp(s.vel * (1 - hum * .5 + Math.random() * hum * .5), 0, 1.2);
      const dur = stepDur(st.abs);
      const rt  = Math.max(1, Math.round(s.ratch));
      for (let k = 0; k < rt; k++) {
        const tt = t + k * dur / rt + (hum ? rnd(.012 * hum, -.006 * hum) : 0);
        const g  = clamp(s.gate * m.params.gdef.effective() * dur / rt, .01, 4);
        if (s.slide && k === 0) cvP.offset.setTargetAtTime(n / 48, tt, m.params.glide.effective() * .4);
        else                    cvP.offset.setValueAtTime(n / 48, tt);
        cvV.offset.setValueAtTime(vel, tt);
        fireTrig(jg, tt, vel, g, 60 + n);                       // ← note number rides along (POLY)
      }
    }

    /* ===== BLOCK: RECORDING (called by the note-input hub when st.rec) ===== */
    m.recNote = (midi, vel) => {
      const L = Math.round(m.params.len.value);
      let i;
      if (transport.playing) {                                  // live: snap to the nearest step
        const tn = now();
        const cur = [...st.hist].reverse().find(e => e.t <= tn) || st.hist[0];
        if (!cur) return;
        i = cur.i;
        if (m.params.dir.value === 'fwd' && tn - cur.t > cur.dur * .5) i = (i + 1) % L;   // late → next step
      } else {                                                  // stopped: step-record
        i = st.recPos % L;
        st.recPos = (i + 1) % L;
      }
      const root = NOTE.indexOf(m.params.root.value);
      let n = midi - 60 - root - Math.round(m.params.trans.value) - Math.round(m.params.oct.value) * 12;
      while (n < 0)  n += 12;                                   // fold into the 0..24 range
      while (n > 24) n -= 12;
      const ed = stateEditor(m);
      Object.assign(st.steps[i], { on: true, note: n, vel: clamp(vel, .1, 1) });
      ed.commit('record note');
    };

    /** Consume playhead entries whose time has come. Called from sched() AND draw(),
        so the queue can't grow while the module is off-screen/collapsed. */
    function drainQ() {
      const tn = now();
      while (st.q.length && st.q[0].t <= tn) {
        const e = st.q.shift();
        st.play = e.i;
        if (e.b >= 0 && e.b !== st.bank) m.setBank(e.b);        // view follows the song
      }
    }

    /* ===== BLOCK: DRAWING ===== */
    let frameN = 0;
    m.draw = () => {
      const W = cnv.W, H = cnv.H, { L, sw, gh } = geo();
      drainQ();
      if (!transport.playing) st.play = -1;
      if ((frameN++ & 31) === 0) refreshUI();                   // keeps "has content" dots fresh
      ctx.clearRect(0, 0, W, H);
      for (let i = 0; i < L; i++) {
        const s = st.steps[i], x = PADX + i * sw;
        ctx.fillStyle = (i % 4 === 0) ? 'rgba(255,255,255,.055)' : 'rgba(255,255,255,.022)';
        ctx.fillRect(x, TOP, sw - 1.5, gh);
        if (i === st.play) { ctx.fillStyle = 'rgba(251,113,133,.22)'; ctx.fillRect(x, TOP, sw - 1.5, gh); }
        if (st.rec && !transport.playing && i === st.recPos % L) {     // step-record cursor
          ctx.strokeStyle = '#fb7185'; ctx.lineWidth = 1.5; ctx.strokeRect(x, TOP, sw - 1.5, gh);
        }
        if (!s.on) continue;
        const ph = (s.note / 24) * (gh - 10) + 6;
        const grd = ctx.createLinearGradient(0, TOP + gh - ph, 0, TOP + gh);
        grd.addColorStop(0, `rgba(251,113,133,${.35 + s.vel * .65})`);
        grd.addColorStop(1, 'rgba(251,113,133,.12)');
        ctx.fillStyle = grd;
        ctx.fillRect(x + 1, TOP + gh - ph, sw - 3.5, ph);
        ctx.fillStyle = `rgba(255,255,255,${.35 + s.vel * .6})`;
        ctx.fillRect(x + 1, TOP + gh - ph, sw - 3.5, 2);
        let ov = null;
        if (st.mode === 'vel')        ov = s.vel;
        else if (st.mode === 'gate')  ov = s.gate;
        else if (st.mode === 'prob')  ov = s.prob;
        else if (st.mode === 'ratch') ov = (s.ratch - 1) / 3;
        else if (st.mode === 'slide') ov = s.slide;
        if (ov != null) {
          ctx.fillStyle = '#fde047'; ctx.globalAlpha = .85;
          ctx.fillRect(x + sw * .3, TOP + gh - ov * gh - 2, sw * .4, 3);
          ctx.globalAlpha = 1;
        }
        if (s.slide) {
          ctx.strokeStyle = 'rgba(253,224,71,.8)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x + 1, TOP + gh - 2); ctx.lineTo(x + sw - 3, TOP + gh - 2); ctx.stroke();
        }
        if (s.ratch > 1) {
          ctx.fillStyle = '#fff';
          for (let k = 0; k < s.ratch; k++) ctx.fillRect(x + 2 + k * 3, TOP + 2, 2, 2);
        }
      }
      ctx.fillStyle = 'rgba(255,255,255,.45)';
      ctx.font = '8px ui-monospace,monospace';
      const sc = SCALES[m.params.scale.value], root = NOTE.indexOf(m.params.root.value);
      const cur = st.steps[Math.max(0, st.play)];
      if (cur) {
        ctx.fillText(noteName(60 + quantN(cur.note + root, sc, root)
          + Math.round(m.params.trans.value) + Math.round(m.params.oct.value) * 12), 4, H - 4);
      }
      ctx.fillText('ABCDEFGH'[st.bank] + ' · ' + st.mode.toUpperCase() + ' · ' + L + ' steps' +
                   (st.rec ? ' · REC' : ''), W - 150, H - 4);
    };
    refreshUI();
  },

  /* ===== BLOCK: SAVE / LOAD / UNDO SNAPSHOT / SHARE CODEC ===== */
  /** Disk format. Untouched patterns are stored as null to keep files small. */
  save: m => ({ banks: m.state.banks.map(b => m.isDefaultBank(b) ? null : b),
                bank: m.state.bank, mode: m.state.mode }),
  load: (m, s) => {
    if (!s || typeof s !== 'object') return;
    const st = m.state;
    if (Array.isArray(s.banks)) {
      s.banks.slice(0, SEQ_BANKS).forEach((b, i) => { b ? m.fillBank(st.banks[i], b) : m.resetBank(st.banks[i]); });
    } else if (Array.isArray(s.steps)) {                        // legacy single-pattern files
      m.fillBank(st.banks[0], s.steps);
    }
    if (Number.isFinite(+s.bank)) m.setBank(+s.bank);
    if (SEQ_MODES.includes(s.mode)) st.mode = s.mode;
    m.refreshUI();
  },
  /** Undo tracks patterns only (not lane/record UI state). */
  snap: m => ({ banks: m.state.banks, bank: m.state.bank }),
  /** Share-link codec: banks → compact form (untouched banks = 0, trailing zeros trimmed). */
  pack: m => {
    const ks = m.state.banks.map(b => m.isDefaultBank(b) ? 0 : seqPackSteps(b));
    while (ks.length && ks[ks.length - 1] === 0) ks.pop();
    return { k: ks.length ? ks : undefined, a: m.state.bank || undefined };
  },
  unpack: p => {
    if (!p || typeof p !== 'object') return null;
    if (Array.isArray(p.k)) {
      return { banks: Array.from({ length: SEQ_BANKS }, (_, i) => p.k[i] ? seqUnpackSteps(p.k[i]) : null),
               bank: p.a | 0 };
    }
    if ('o' in p) return { banks: [seqUnpackSteps(p)] };        // older links: one pattern
    return { banks: [], bank: p.a | 0 };
  }
};
