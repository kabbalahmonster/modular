/* =============================================================================
 * 14 · PRESETS & SERIALISATION
 * -----------------------------------------------------------------------------
 * Built-in racks are written as code (clearer and safer than raw JSON), user
 * patches are serialised to a small JSON object:
 *
 *   { v, bpm, name, date,
 *     mods:[ {id,t,x,y,c,p:{paramId:value},s:<def.save()>} ],
 *     cs:  [ {f:[modId,jackId], t:[modId, jackId | '#paramId'], a:depth} ] }
 * ==========================================================================*/

/* -----------------------------------------------------------------------------
 * 14.1 · GRAPH FRAGMENTS
 * -----------------------------------------------------------------------------
 * SCHEMA v2
 *   { v, kind:'patch'|'fragment', bpm?,
 *     mods:[ {id,t,n,x,y,c,p:{paramId:value},s:<def.save()>} ],
 *     cs:  [ {f:[modId,jackId], t:[modId, jackId | '#paramId'], a:depth} ] }
 *
 *   n = display title ("OSC 2")   kept only when restoring (undo), not on paste.
 * v1 files (no `n`, no `kind`) load unchanged through migrate().
 *
 * Ids inside a fragment are only *labels*. They are remapped on import unless
 * opts.keepIds is set (used by undo/redo to restore exact identities).
 * --------------------------------------------------------------------------- */
 const SCHEMA = 2;
/** Schema upgraders: MIGRATIONS[n] turns a version-n object into version n+1. */
const MIGRATIONS = {
  1: d => { d.v = 2; return d; }          // v1 → v2: layout identical, `n`/`kind` are optional
};
/** Validate + upgrade. Throws on anything that is not a fragment/patch. */
function migrate(d) {
  if (!d || !Array.isArray(d.mods)) throw new Error('not a patch or fragment');
  d.v = d.v || 1;
  if (d.v > SCHEMA) throw new Error('file was made by a newer version');
  while (d.v < SCHEMA) {
    const up = MIGRATIONS[d.v];
    if (!up) throw new Error('no migration from v' + d.v);
    d = up(d);
  }
  d.cs = Array.isArray(d.cs) ? d.cs : [];
  return d;
}
/** Module lookup by id (linear is fine at rack sizes; swap for a Map if needed). */
const modById = id => modules.find(m => m.id === id) || null;
/** One module -> plain JSON (deep-copied, safe to keep in clipboard/history). */
function exportModule(m) {
  return {
    id: m.id,
    t:  m.type,
    n:  m.el.querySelector('.ttl').textContent,
    x:  Math.round(m.x * 10) / 10,
    y:  Math.round(m.y * 10) / 10,
    c:  m.el.classList.contains('col') ? 1 : 0,
    p:  Object.fromEntries(m.plist.map(p => [p.id, p.value])),
    s:  m.def.save ? JSON.parse(JSON.stringify(m.def.save(m))) : null,
    mc: (() => {                                      // MIDI-learn mappings (survive copy/paste + save)
      const o = {};
      m.plist.forEach(p => { if (p.midi) o[p.id] = [p.midi.ch, p.midi.cc]; });
      return Object.keys(o).length ? o : undefined;
    })(),
  };
}
/** One live connection -> a reference that survives module re-creation. */
function cableRef(c) {
  return {
    f: [c.from.m.id, c.from.j.id],
    t: [c.to.m.id, c.to.p ? '#' + c.to.p.id : c.to.j.id],
    a: c.amount
  };
}
/** Stable string key for a cable reference (ignores depth). */
const refKey = ref => ref.f.join('.') + '>' + ref.t.join('.');
/** Find the live connection matching a reference (or null). */
function findConnByRef(ref) {
  const k = refKey(ref);
  return conns.find(c => refKey(cableRef(c)) === k) || null;
}
/**
 * Create the connection described by `ref`.
 * @param {object} ref     {f,t,a}
 * @param {function} lookup  saved module id -> live module (default: by id)
 */
function connectRef(ref, lookup = modById) {
  const a = lookup(ref.f[0]), b = lookup(ref.t[0]);
  if (!a || !b) return null;
  const fj = a.outs.find(j => j.id === ref.f[1]);
  if (!fj) return null;
  if (ref.t[1][0] === '#') {                         // '#paramId' = modulation
    const p = b.params[ref.t[1].slice(1)];
    return p ? connect(fj, { m: b, param: p }, ref.a) : null;
  }
  const tj = b.ins.find(j => j.id === ref.t[1]);
  return tj ? connect(fj, tj, ref.a) : null;
}
/**
 * Export a set of modules as a fragment.
 * @param {object[]} mods   modules to include (default: everything)
 * @param {object} [o]
 * @param {boolean} [o.cables=true]  include cables whose BOTH ends are in `mods`
 */
function exportFragment(mods = modules, { cables = true } = {}) {
  const set = new Set(mods);
  const ordered = modules.filter(m => set.has(m));      // deterministic order
  return {
    v: SCHEMA, kind: 'fragment',
    mods: ordered.map(exportModule),
    cs: cables ? conns.filter(c => set.has(c.from.m) && set.has(c.to.m)).map(cableRef) : []
  };
}
/** Whole rack -> patch object (fragment + tempo). */
function serialize() {
  const d = { ...exportFragment(modules), kind: 'patch', bpm: transport.bpm };
  const sg = song.snapshot(true);                       // drops clips of deleted sequencers
  if (sg.on || sg.loop || sg.bars !== 8 || Object.keys(sg.tracks).length || sg.scenes.length || sg.lanes.length) d.song = sg;
  d.master = masterSnapshot();
  return d;
}
/**
 * Import a fragment into the LIVE rack without touching anything else.
 *
 * @param {object} frag
 * @param {object} [o]
 * @param {boolean} [o.keepIds=false]  restore mode: reuse saved ids AND titles
 *                                     (ids already taken fall back to fresh ones)
 * @param {number}  [o.dx=0]           offset added to every module position
 * @param {number}  [o.dy=0]
 * @param {{x:number,y:number}} [o.at] if given, the fragment's top-left corner
 *                                     is moved to this scene position
 * @returns {{modules:object[], conns:object[], idMap:Map<string,object>, skipped:number}}
 *          idMap maps SAVED id -> new module
 */
function importFragment(frag, o = {}) {
  const { keepIds = false, dx = 0, dy = 0, at = null } = o;
  const d    = migrate(JSON.parse(JSON.stringify(frag)));   // never mutate the caller's data
  const recs = d.mods.filter(r => r && DEFS[r.t]);          // silently skip unknown types
  const out  = { modules: [], conns: [], idMap: new Map(), skipped: d.mods.length - recs.length };
  if (!recs.length) return out;
  let ox = dx, oy = dy;
  if (at) {
    ox += at.x - Math.min(...recs.map(r => r.x));
    oy += at.y - Math.min(...recs.map(r => r.y));
  }
  for (const r of recs) {
    const reuse = keepIds && typeof r.id === 'string' && /^m\d{1,9}$/.test(r.id) && !modById(r.id);
    const m = addModule(r.t, Math.round(r.x + ox), Math.round(r.y + oy), reuse ? r.id : undefined);
    if (!m) continue;
    out.idMap.set(r.id, m);
    out.modules.push(m);
    try {                                        // bad state in one record never aborts the load
      if (keepIds && r.n) restoreTitle(m, r.n);
      const pr = (r.p && typeof r.p === 'object') ? r.p : {};
      for (const k of Object.keys(pr)) {
        const q = Object.hasOwn(m.params, k) ? m.params[k] : null, v = pr[k];
        if (!q) continue;
        if (q.k === 'select' ? !q.opts.includes(v) : !(typeof v === 'number' && isFinite(v))) continue;
        q.setValue(v, true);                     // knobs are also clamped by setValue
      }
      if (r.s && m.def.load) m.def.load(m, r.s);
      const mc = (r.mc && typeof r.mc === 'object') ? r.mc : {};
      for (const k of Object.keys(mc))           // restore MIDI mappings
        if (Object.hasOwn(m.params, k) && Array.isArray(mc[k]) && Number.isFinite(+mc[k][1]))
          setMidi(m.params[k], +mc[k][0] || null, +mc[k][1]);
    } catch (err) { console.error('[import] bad data for ' + r.t, err); }
    if (r.c) m.setCollapsed(true);
    syncToTransport(m);                       // params (div, len…) are final now
  }
  for (const c of d.cs) {
    const made = connectRef(c, id => out.idMap.get(id));
    if (made) out.conns.push(made);
  }
  wiresDirty = true;
  return out;
}
/** Restore a saved title and keep the per-type counter ahead of it. */
function restoreTitle(m, name) {
  if (typeof name !== 'string' || !name.startsWith(m.def.name + ' ') || !/^\d{1,6}$/.test(name.slice(m.def.name.length + 1))) return;
  m.el.querySelector('.ttl').textContent = name; m.el.dataset.name = name;
  const n = parseInt(name.slice(m.def.name.length), 10);
  if (n > (modCount[m.type] || 0)) modCount[m.type] = n;
}
/** Delete every module (and therefore every cable). Ids keep counting up on purpose:
    never reusing an id is what makes history entries safe across loads. */
function clearPatch() {
  [...modules].forEach(removeModule);
  modCount = {};
  song.restore();                              // song state belongs to the rack (undo restores it)
  selSet.clear(); selMod = null;
}
/** Raw, history-free patch load. Used by deserialize() and by undo/redo. */
function loadPatchData(d) {
  const data = migrate(JSON.parse(JSON.stringify(d)));
  clearPatch();
  song.restore(data.song);                              // undefined → resets to defaults
  masterRestore(data.master);
  transport.setTempo(data.bpm || 120);
  return importFragment(data, { keepIds: true });
}
/**
 * After a rack is built: measure everything, (touch only) push apart modules that overlap because
 * touch-sized controls make them taller than the desktop layout they were placed for, then frame it.
 */
function settleRack(delay = 60) {
  const pass = () => {
    modules.forEach(measure); modules.forEach(measure);     // twice: measure() may resize a canvas, which changes the height it reads
    if (UIM.touch) deoverlap();
    if (!viewUI.touched) fitView();
    wiresDirty = true;
  };
  setTimeout(() => { viewUI.touched = false; pass(); }, delay);
  setTimeout(pass, delay + 700);                             // some modules finish their layout a beat later
}
/** Move modules DOWN just enough that none overlap (keeps columns and order). Positions only; no undo step. */
function deoverlap(gap = 24) {
  const order = [...modules].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const placed = [];
  for (const m of order) {
    let moved = true, guard = 0;
    while (moved && guard++ < 50) {
      moved = false;
      for (const p of placed) {
        if (m.x < p.x + p.w + 8 && m.x + m.w + 8 > p.x && m.y < p.y + p.hh + gap && m.y + m.hh + gap > p.y) {
          m.y = Math.round(p.y + p.hh + gap); moved = true;
        }
      }
    }
    placed.push(m);
    if (m.el.style.top !== m.y + 'px') placeModule(m, m.x, m.y);
  }
}
/** Public: load a patch object (undoable). */
function deserialize(d) {
  history.replace('load patch', () => loadPatchData(d));
  settleRack(80);
}
function loadBuiltin(name) {
  history.replace('load ' + name, () => { clearPatch(); (BUILTIN[name] || P_init)(); });
  settleRack(60);
  showInsp();
}



/* ---------------------------------------------------- built-in rack: INIT */
function P_init() {
  const o = addModule('out', 640, 120);
  const s = addModule('scope', 140, 120);
  connect(o.outs[0], s.ins[0]);
}

/* ---------------------------------------------------- built-in rack: ACID */
function P_acid() {
  clock.bpm = 128; $('#bpm').value = 128;

  const seq = addModule('seq',    40,  40);
  const osc = addModule('osc',   560,  40);
  const env = addModule('env',   560, 330);
  const flt = addModule('filter',850,  40);
  const cr  = addModule('crush', 850, 330);
  const ec  = addModule('echo', 1130,  40);
  const vca = addModule('vca',  1130, 330);
  const lfo = addModule('lfo',    40, 470);
  const out = addModule('out',  1400,  40);
  const sc  = addModule('scope',1400, 220);

  seq.state.steps.forEach((s, i) => {
    s.on    = i % 16 !== 3 && i % 16 !== 11;
    s.note  = [0,0,12,3,0,7,0,10,0,5,12,0,3,0,7,15][i % 16];
    s.vel   = i % 4 === 0 ? 1 : .7;
    s.gate  = .55;
    s.slide = (i % 8 === 6) ? 1 : 0;
    s.ratch = i === 14 ? 3 : 1;
  });
  seq.params.scale.setValue('PentMin');
  seq.params.div.setValue('1/16');
  seq.params.swing.setValue(.12);

  osc.params.wave.setValue('saw');
  osc.params.lvl.setValue(.55);
  osc.params.sub.setValue(.35);

  flt.params.freq.setValue(320);
  flt.params.q.setValue(12);
  flt.params.slope.setValue(1);
  flt.params.drive.setValue(2.4);

  env.params.a.setValue(.004);
  env.params.d.setValue(.18);
  env.params.s.setValue(.08);
  env.params.r.setValue(.12);
  env.params.vel.setValue(.5);                   // accents: velocity shapes the envelope peak

  cr.params.bits.setValue(11);
  cr.params.mix.setValue(.45);
  cr.params.drive.setValue(2);

  ec.params.sync.setValue('1/8T');
  ec.params.fb.setValue(.42);
  ec.params.mix.setValue(.3);

  lfo.params.rate.setValue(.12);
  lfo.params.dep.setValue(.35);

  vca.params.gain.setValue(0);

  connect(seq.outs[0], env.ins[0]);                                  // gate  → env
  connect(seq.outs[1], { m: osc, param: osc.params.fine }, 1);       // pitch → osc (1:1)
  connect(env.outs[0], { m: flt, param: flt.params.freq }, .62);     // env   → cutoff
  connect(env.outs[0], { m: vca, param: vca.params.gain }, 1);       // env   → vca (closes between notes)
  connect(lfo.outs[0], { m: flt, param: flt.params.freq }, .25);     // lfo   → cutoff

  connect(osc.outs[0], flt.ins[0]);
  connect(flt.outs[0], cr.ins[0]);
  connect(cr.outs[0],  vca.ins[0]);
  connect(vca.outs[0], ec.ins[0]);
  connect(ec.outs[0],  out.ins[0]);
  connect(out.outs[0], sc.ins[0]);
}

/* -------------------------------------------- built-in rack: DRUM MACHINE */
function P_drums() {
  clock.bpm = 122; $('#bpm').value = 122;

  const mx  = addModule('mix',   960, 200);
  const rv  = addModule('rev',  1230,  40);
  const out = addModule('out',  1230, 330);
  const sc  = addModule('scope', 960, 430);

  const kits = [
    { eng:'kick',  pat:[1,0,0,0,0,0,1,0,0,0,1,0,0,0,0,0], y: 30, tune:0, dec:.45, snap:.55 },
    { eng:'snare', pat:[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,1], y:270, tune:0, dec:.3,  snap:.5  },
    { eng:'hat',   pat:[1,0,1,1,1,0,1,1,1,1,1,0,1,1,1,1], y:510, tune:2, dec:.12, snap:.2  }
  ];

  kits.forEach((k, i) => {
    const s = addModule('seq',   40, k.y);
    const d = addModule('drum', 560, k.y);

    s.params.div.setValue('1/16');
    s.params.len.setValue(16);
    s.params.swing.setValue(.14);
    s.state.steps.forEach((stp, j) => {
      stp.on   = !!k.pat[j % 16];
      stp.vel  = j % 4 === 0 ? 1 : rnd(.85, .5);
      stp.gate = .4;
    });

    d.params.eng.setValue(k.eng);
    d.params.tune.setValue(k.tune);
    d.params.dec.setValue(k.dec);
    d.params.snap.setValue(k.snap);
    d.params.drive.setValue(i === 0 ? 2.2 : 1.4);

    connect(s.outs[0], d.ins[0]);                                  // gate → drum
    connect(d.outs[0], mx.ins[i]);                                 // drum → mixer
    connect(s.outs[2], { m: d, param: d.params.lvl }, .25);        // vel  → level
  });

  rv.params.mix.setValue(.22);
  rv.params.size.setValue(1.6);

  connect(mx.outs[0],  rv.ins[0]);
  connect(rv.outs[0],  out.ins[0]);
  connect(out.outs[0], sc.ins[0]);
  sc.params.mode.setValue('stack');
}

/* ------------------------------------------------- built-in rack: AMBIENT */
function P_ambient() {
  clock.bpm = 68; $('#bpm').value = 68;

  const seq = addModule('seq',    40,  40);
  const o1  = addModule('osc',   560,  40);
  const o2  = addModule('osc',   560, 330);
  const flt = addModule('filter',850,  40);
  const env = addModule('env',   850, 330);
  const l1  = addModule('lfo',    40, 470);
  const l2  = addModule('lfo',   280, 470);
  const rv  = addModule('rev',  1130,  40);
  const ec  = addModule('echo', 1130, 330);
  const out = addModule('out',  1420,  40);
  const sc  = addModule('scope',1420, 220);
  const vca = addModule('vca',  1130, 560);

  seq.params.div.setValue('1/2');
  seq.params.scale.setValue('Lydian');
  seq.params.len.setValue(8);
  seq.state.steps.forEach((s, i) => {
    s.on = i < 8;
    s.note = [0,7,4,11,2,9,5,12][i % 8];
    s.gate = 1; s.vel = .8; s.slide = 1;
  });

  o1.params.wave.setValue('glass'); o1.params.lvl.setValue(.35); o1.params.oct.setValue(0);
  o2.params.wave.setValue('organ'); o2.params.lvl.setValue(.3);
  o2.params.fine.setValue(9);       o2.params.oct.setValue(-1);      // gentle detune

  flt.params.freq.setValue(900); flt.params.q.setValue(3);

  env.params.a.setValue(1.2); env.params.d.setValue(2);
  env.params.s.setValue(.5);  env.params.r.setValue(3.5);

  l1.params.rate.setValue(.07); l1.params.dep.setValue(.5);
  l2.params.wave.setValue('random'); l2.params.rate.setValue(.3); l2.params.dep.setValue(.2);

  rv.params.size.setValue(5.5); rv.params.mix.setValue(.55); rv.params.damp.setValue(.6);
  ec.params.sync.setValue('1/4'); ec.params.fb.setValue(.55); ec.params.mix.setValue(.4);

  vca.params.gain.setValue(0);

  connect(seq.outs[0], env.ins[0]);
  connect(seq.outs[1], { m: o1,  param: o1.params.fine }, 1);
  connect(seq.outs[1], { m: o2,  param: o2.params.fine }, 1);
  connect(l1.outs[0],  { m: flt, param: flt.params.freq }, .4);
  connect(l2.outs[0],  { m: o2,  param: o2.params.fine }, .02);   // tiny random detune
  connect(env.outs[0], { m: flt, param: flt.params.freq }, .3);
  connect(env.outs[0], { m: vca, param: vca.params.gain }, .9);

  connect(o1.outs[0], flt.ins[0]);
  connect(o2.outs[0], flt.ins[0]);
  connect(flt.outs[0], vca.ins[0]);
  connect(vca.outs[0], ec.ins[0]);
  connect(ec.outs[0],  rv.ins[0]);
  connect(rv.outs[0],  out.ins[0]);
  connect(out.outs[0], sc.ins[0]);
  sc.params.mode.setValue('xy');
}

/* --------------------------------------------- built-in rack: FILTH LAB (FX)
 * Half-time 140 BPM: a talking growl bass (OSC → GROWL morphed by a synced LFO
 * → SMASH → SHIFT wide → STUTTER auto-rolls → PUMP retriggered by the kick)
 * over a kick/snare/hat lane. Showcases every FX LAB module.            */
function P_filth() {
  clock.bpm = 140; $('#bpm').value = 140;
  /* bass line */
  /* columns laid out from measured module sizes, 30 px gutters */
  const sq  = addModule('seq',      40,  40);
  const lfo = addModule('lfo',      40, 403);
  const osc = addModule('osc',     540,  40);
  const env = addModule('env',     540, 376);
  const gr  = addModule('growl',   826,  40);
  const vca = addModule('vca',     826, 361);
  const sm  = addModule('smash',  1118,  40);
  const sh  = addModule('shift',  1118, 335);
  const stt = addModule('stutter',1398,  40);
  const pmp = addModule('pump',   1398, 327);
  const out = addModule('out',    1728,  40);
  const sc  = addModule('scope',  1728, 228);
  /* drums */
  const kq  = addModule('seq',  40,  740), kd = addModule('drum', 540,  740);
  const sq2 = addModule('seq',  40, 1103), sd = addModule('drum', 540, 1103);
  const hq  = addModule('seq',  40, 1466), hd = addModule('drum', 540, 1466);
  const mx  = addModule('mix', 826, 1103), out2 = addModule('out', 1084, 1103);

  sq.params.div.setValue('1/8'); sq.params.len.setValue(16); sq.params.scale.setValue('Minor'); sq.params.oct.setValue(-2);
  sq.params.glide.setValue(.05);
  const notes = [0, 0, 0, 12, 0, 0, 3, 0, 0, 0, 7, 0, 5, 0, 10, 7], ons = [1,0,1,1, 1,0,1,0, 1,0,1,1, 0,1,1,0];
  sq.state.steps.forEach((s, i) => { s.on = !!ons[i % 16]; s.note = notes[i % 16]; s.gate = .92; s.vel = i % 4 ? .8 : 1; s.slide = i % 8 === 3 ? 1 : 0; });
  osc.params.wave.setValue('saw'); osc.params.sub.setValue(.45); osc.params.lvl.setValue(.6);
  env.params.a.setValue(.004); env.params.d.setValue(.25); env.params.s.setValue(.85); env.params.r.setValue(.06);
  lfo.params.sync.setValue('1/8'); lfo.params.wave.setValue('triangle');
  gr.params.drive.setValue(9); gr.params.grit.setValue(.55); gr.params.reso.setValue(2.2); gr.params.morph.setValue(.45);
  sm.params.depth.setValue(.7);
  sh.params.mode.setValue('wide'); sh.params.shift.setValue(.12); sh.params.fb.setValue(.35); sh.params.mix.setValue(.3);
  stt.params.mode.setValue('roll'); stt.params.div.setValue('1/16'); stt.params.chance.setValue(.18); stt.params.span.setValue(3);
  pmp.params.depth.setValue(.75); pmp.params.rate.setValue('1/4');
  vca.params.gain.setValue(0);

  connect(sq.outs[0], env.ins[0]);
  connect(sq.outs[1], { m: osc, param: osc.params.fine }, 1);
  connect(env.outs[0], { m: vca, param: vca.params.gain }, 1);
  connect(lfo.outs[0], { m: gr, param: gr.params.morph }, .9);
  connect(osc.outs[0], gr.ins[0]);
  connect(gr.outs[0], vca.ins[0]);
  connect(vca.outs[0], sm.ins[0]);
  connect(sm.outs[0], sh.ins[0]);
  connect(sh.outs[0], stt.ins[0]);
  connect(stt.outs[0], pmp.ins[0]);
  connect(pmp.outs[0], out.ins[0]);
  connect(out.outs[0], sc.ins[0]);

  /* half-time drums: kick, snare on 3, 16th hats */
  const lane = (s, d, eng, on, vel) => {
    s.params.div.setValue('1/16'); s.params.len.setValue(32);
    s.state.steps.forEach((st, i) => { st.on = on(i); st.vel = vel(i); st.gate = .3; });
    d.params.eng.setValue(eng);
    connect(s.outs[0], d.ins[0]);
  };
  lane(kq, kd, 'kick',  i => [0, 10, 16, 22].includes(i), () => 1);
  lane(sq2, sd, 'snare', i => i === 8 || i === 24, () => 1);
  lane(hq, hd, 'hat',   i => i % 2 === 0, i => (i % 4 ? .45 : .8));
  kd.params.drive.setValue(3); kd.params.dec.setValue(.5);
  sd.params.dec.setValue(.45); sd.params.tone.setValue(.65);
  hd.params.dec.setValue(.08); hd.params.lvl.setValue(.6);
  connect(kd.outs[0], mx.ins[0]); connect(sd.outs[0], mx.ins[1]); connect(hd.outs[0], mx.ins[2]);
  connect(mx.outs[0], out2.ins[0]);
  connect(kq.outs[0], pmp.ins[1]);                                  // kick gate retriggers the PUMP
  out.params.gain.setValue(.7); out2.params.gain.setValue(.8);
}

/** Built-in racks, shown in the preset dropdown and the library. */
const BUILTIN = { init: P_init, acid: P_acid, drums: P_drums, ambient: P_ambient, filth: P_filth };
