/* =============================================================================
 * 20 · SONG (data model + arranger panel)
 * ==========================================================================*/
/* ===== BLOCK: SONG MODEL (scenes) ==========================================
 * A song is a row of SCENES. Each scene has a length in bars and says:
 *   seq   which pattern every SEQ plays ({seqId: 0..7}, -1 = silent; a SEQ that
 *         is not listed simply plays its own selected pattern)
 *   sweep true = knob values GLIDE from the previous scene's values to this
 *         scene's across its length (builds, fades); false = they CUT at its start
 *   fx    end-of-scene fills: roll (snare roll, last bar) · gap (silence on the last
 *         beat — the breath before a drop) · stutter (STUTTER modules engage)
 * Knob automation lives in LANES: {key:'m3.freq', home, vals:{sceneId: value}}.
 * A scene without its own value holds the previous scene's (or the lane's home).
 * Legacy per-SEQ clip arrangements (song.tracks) are converted to scenes on load.
 * ========================================================================== */
const SCENE_KINDS = {
  intro: { label: 'Intro', color: '#22d3ee' },
  verse: { label: 'Verse', color: '#4ade80' },
  build: { label: 'Build', color: '#fbbf24' },
  drop:  { label: 'Drop',  color: '#ff3355' },
  break: { label: 'Break', color: '#a78bfa' },
  outro: { label: 'Outro', color: '#94a3b8' }
};
const SCENE_KIND_LIST = Object.keys(SCENE_KINDS);
const MAX_SCENES = 64, MAX_LANES = 48, MAX_SCENE_BARS = 128;

const song = {
  on: false,               // arrangement controls the rack
  loop: false,             // transport wraps at the song end
  bars: 8,                 // total length (derived from scenes when there are any)
  scenes: [],
  lanes: [],
  tracks: Object.create(null),   // legacy clip lanes; only used when there are no scenes
  loopScene: null,         // scene id looped while editing (null = off)
  sel: -1,                 // UI: selected scene index
  capture: true,           // UI: knob turns are written into the selected scene
  starts: [0],             // derived: start bar of each scene, plus the total at the end
  rev: 0, sid: 1,

  /** Scene playing at `beat`: {k, s, b0 (start beat), len (beats), frac} or null past the end. */
  sceneAt(beat) {
    const S = this.scenes;
    if (!S.length) return null;
    const bar = (beat + 1e-4) / 4, st = this.starts;
    if (bar < 0 || bar >= st[S.length]) return null;
    let lo = 0, hi = S.length - 1;                 // binary search over start bars
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (st[mid] <= bar) lo = mid; else hi = mid - 1; }
    const b0 = st[lo] * 4, len = S[lo].bars * 4;
    return { k: lo, s: S[lo], b0, len, frac: clamp((beat - b0) / len, 0, 1) };
  },
  /** Pattern for a SEQ at `beat`: null = not under song control, -1 = silent. */
  bankFor(id, beat) {
    if (!this.on) return null;
    if (this.scenes.length) {
      const a = this.sceneAt(beat);
      if (!a) return -1;                                         // past the end
      if (a.s.fx.gap && a.len - (beat - a.b0) <= 1 + 1e-3 && a.len > 1) return -1;   // the drop gap
      const b = a.s.seq[id];
      return b == null ? null : b;
    }
    const clips = this.tracks[id];                               // legacy clips
    if (!clips || !clips.length) return null;
    const bar = (beat + 1e-3) / 4;
    const c = clips.find(c => bar >= c.s && bar < c.s + c.l);
    return c ? c.b : -1;
  },
  /** Snare-roll fill: a synthetic step for roller SEQs in the last bar of a roll scene. */
  rollFor(id, beat) {
    if (!this.on || !this.scenes.length) return null;
    const a = this.sceneAt(beat);
    if (!a || !a.s.fx.roll || !songRollers().has(id)) return null;
    const fl = Math.min(4, a.len), p = beat - (a.b0 + a.len - fl);
    if (p < -1e-6) return null;
    const x = p / fl * 4;                                        // 0..4 across the fill bar
    const grid = x < 2 ? .5 : .25;                               // 8ths, then 16ths
    const on = Math.abs(x / grid - Math.round(x / grid)) < .03;
    return { on, ratch: x >= 3 ? 2 : 1, vel: .45 + .55 * (x / 4) };
  },
  total() { return this.scenes.reduce((a, s) => a + s.bars, 0); },
  sceneById(id) { return this.scenes.find(s => s.id === id) || null; },
  newId() { return 's' + (this.sid++); },
  /** Plain-object copy. prune = drop references to modules that no longer exist (saving). */
  snapshot(prune) {
    const seqIds = prune ? new Set(modules.filter(m => m.type === 'seq').map(m => m.id)) : null;
    const live = prune ? new Set(modules.map(m => m.id)) : null;
    const tracks = {};
    for (const id in this.tracks)
      if (!seqIds || seqIds.has(id)) tracks[id] = this.tracks[id].map(c => ({ s: c.s, l: c.l, b: c.b }));
    const scenes = this.scenes.map(s => ({
      id: s.id, name: s.name, kind: s.kind, bars: s.bars, sweep: s.sweep, fx: { ...s.fx },
      seq: Object.fromEntries(Object.entries(s.seq).filter(([id]) => !seqIds || seqIds.has(id)))
    }));
    const lanes = this.lanes.filter(L => !live || (live.has(L.mid) && modById(L.mid) && modById(L.mid).params[L.pid]))
      .map(L => ({ key: L.key, home: L.home, vals: { ...L.vals } }));
    return { on: this.on, loop: this.loop, bars: this.bars, tracks, scenes, lanes, loopScene: this.loopScene };
  },
  /** Validated load (undo, patch load, share links). Hostile input is clamped or dropped. */
  restore(d) {
    d = (d && typeof d === 'object') ? d : {};
    this.on = !!d.on; this.loop = !!d.loop;
    this.bars = clamp(Math.round(+d.bars) || 8, 1, 256);
    this.tracks = Object.create(null);
    for (const id of Object.keys(d.tracks || {})) {
      if (!/^m\d{1,9}$/.test(id)) continue;
      const list = (Array.isArray(d.tracks[id]) ? d.tracks[id] : []).slice(0, 256).map(c => ({
        s: Math.max(0, Math.round(+c.s) || 0), l: Math.max(1, Math.round(+c.l) || 1),
        b: clamp(Math.round(+c.b) || 0, 0, SEQ_BANKS - 1) }));
      if (list.length) this.tracks[id] = list;
    }
    const okVal = v => (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && v.length <= 32);
    this.scenes = (Array.isArray(d.scenes) ? d.scenes : []).slice(0, MAX_SCENES)
      .filter(s => s && typeof s === 'object').map(s => {
        const seq = {};
        for (const id of Object.keys(s.seq || {}))
          if (/^m\d{1,9}$/.test(id) && Number.isFinite(+s.seq[id])) seq[id] = clamp(Math.round(+s.seq[id]), -1, SEQ_BANKS - 1);
        const fx = (s.fx && typeof s.fx === 'object') ? s.fx : {};
        return {
          id: (typeof s.id === 'string' && /^s\d{1,6}$/.test(s.id)) ? s.id : null,
          name: String(s.name == null ? '' : s.name).slice(0, 24) || 'Scene',
          kind: (typeof s.kind === 'string' && Object.hasOwn(SCENE_KINDS, s.kind)) ? s.kind : 'verse',
          bars: clamp(Math.round(+s.bars) || 8, 1, MAX_SCENE_BARS),
          sweep: !!s.sweep, fx: { roll: !!fx.roll, gap: !!fx.gap, stutter: !!fx.stutter }, seq };
      });
    const seen = new Set();
    this.sid = 1;
    this.scenes.forEach(s => { const n = s.id ? +s.id.slice(1) : 0; if (n >= this.sid) this.sid = n + 1; });
    this.scenes.forEach(s => { if (!s.id || seen.has(s.id)) s.id = this.newId(); seen.add(s.id); });
    this.lanes = (Array.isArray(d.lanes) ? d.lanes : []).slice(0, MAX_LANES).filter(L =>
      L && typeof L.key === 'string' && /^m\d{1,9}\.[A-Za-z0-9_]{1,24}$/.test(L.key) && okVal(L.home)).map(L => {
        const vals = {};
        for (const sid of Object.keys(L.vals || {})) if (seen.has(sid) && okVal(L.vals[sid])) vals[sid] = L.vals[sid];
        return makeLane(L.key, L.home, vals);
      });
    this.loopScene = (typeof d.loopScene === 'string' && seen.has(d.loopScene)) ? d.loopScene : null;
    /* legacy clip arrangement → scenes (every clip boundary starts a new scene) */
    if (!this.scenes.length && Object.keys(this.tracks).length) {
      const cuts = new Set([0, this.bars]);
      for (const id in this.tracks) this.tracks[id].forEach(c => { cuts.add(c.s); cuts.add(Math.min(this.bars, c.s + c.l)); });
      const b = [...cuts].filter(x => x <= this.bars).sort((x, y) => x - y);
      for (let i = 0; i + 1 < b.length && this.scenes.length < MAX_SCENES; i++) {
        const seq = {};
        for (const id in this.tracks) {
          const c = this.tracks[id].find(c => b[i] >= c.s && b[i] < c.s + c.l);
          seq[id] = c ? c.b : -1;
        }
        this.scenes.push({ id: this.newId(), name: 'Part ' + (i + 1), kind: 'verse', bars: b[i + 1] - b[i],
                           sweep: false, fx: { roll: false, gap: false, stutter: false }, seq });
      }
      this.tracks = Object.create(null);
    }
    this.sel = this.scenes.length ? clamp(this.sel, 0, this.scenes.length - 1) : -1;
    this.touch();
  },
  /** Recompute derived data, bump the revision, re-apply the loop region. */
  touch() {
    this.starts = [0];
    for (const s of this.scenes) this.starts.push(this.starts[this.starts.length - 1] + s.bars);
    if (this.scenes.length) this.bars = this.total();
    if (this.loopScene && !this.sceneById(this.loopScene)) this.loopScene = null;
    this.rev++;
    songRollersCache = null;
    applySongToTransport();
  }
};
/** A lane object (key is "moduleId.paramId"). */
function makeLane(key, home, vals = {}) {
  const i = key.indexOf('.');
  return { key, mid: key.slice(0, i), pid: key.slice(i + 1), home, vals };
}
/** The loop region follows the song: whole song, or the scene being edited. */
function applySongToTransport() {
  const ls = song.loopScene && song.sceneById(song.loopScene);
  if (ls) { const k = song.scenes.indexOf(ls); transport.setLoop(song.starts[k] * 4, song.starts[k + 1] * 4); }
  else if (song.loop) transport.setLoop(0, song.bars * 4);
  else transport.setLoop(0, 0);
}
/** Called by the scheduler: without a loop, song mode stops at the end. */
function songTick() {
  if (song.on && !song.loop && !song.loopScene && transport.playing && transport.beatAt() >= song.bars * 4) {
    transport.stop(true);
    toast('song finished');
  }
}
/** Record a song edit as one undo step. `before` = song.snapshot() taken before editing. */
function songCommit(label, before) {
  const after = song.snapshot();
  song.touch();
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  history.record({ label, undo() { song.restore(before); }, redo() { song.restore(after); } });
}
/** Run a song edit (snapshot → change → commit). */
function songEdit(label, fn) { const before = song.snapshot(); fn(); songCommit(label, before); }


/* ===== BLOCK: TRACK ROLES ===================================================
 * What does each SEQ play? Read from the cables, so nothing has to be tagged:
 * gate → DRUM (by engine) · gate → POLY = chords · pitch into a low OSC = bass.
 * ========================================================================== */
const ROLE_ICON = { kick: '◉', snare: '✶', hat: '⋰', perc: '◌', bass: '▂', lead: '♪', chords: '♫', other: '·' };
const ROLE_COLOR = { kick: '#fb923c', snare: '#fde047', hat: '#38bdf8', perc: '#f472b6', bass: '#a78bfa',
                     lead: '#22d3ee', chords: '#e879f9', other: '#94a3b8' };
function seqRole(sq) {
  const outs = conns.filter(c => c.from.m === sq);
  const gateTo = outs.filter(c => c.from.j.id === 'gate').map(c => c.to.m);
  const drum = gateTo.find(m => m.type === 'drum');
  if (drum) {
    const e = drum.params.eng.value;
    return e === 'kick' ? 'kick' : (e === 'snare' || e === 'clap') ? 'snare' : e === 'hat' ? 'hat' : 'perc';
  }
  if (gateTo.some(m => m.type === 'poly')) return 'chords';
  const pitchTo = outs.filter(c => c.from.j.id === 'pitch').map(c => c.to.m);
  if (!gateTo.length && !pitchTo.length) return 'other';
  const osc = pitchTo.find(m => m.type === 'osc');
  const low = sq.params.oct.value < 0 || (osc && osc.params.oct.value < 0);
  return low ? 'bass' : 'lead';
}
/** SEQs that play snare rolls: snares/claps, else the busiest non-kick drum lane. */
let songRollersCache = null;
function songRollers() {
  if (songRollersCache && songRollersCache.n === conns.length + modules.length) return songRollersCache.set;
  const seqs = modules.filter(m => m.type === 'seq');
  let ids = seqs.filter(m => seqRole(m) === 'snare').map(m => m.id);
  if (!ids.length) {
    const cand = seqs.filter(m => ['hat', 'perc'].includes(seqRole(m)))
      .sort((a, b) => b.state.banks[b.state.bank].filter(s => s.on).length - a.state.banks[a.state.bank].filter(s => s.on).length);
    if (cand.length) ids = [cand[0].id];
  }
  songRollersCache = { n: conns.length + modules.length, set: new Set(ids) };
  return songRollersCache.set;
}


/* ===== BLOCK: PLAYBACK — automation + fills =================================
 * Runs from the live scheduler tick AND the offline render tick, so bounces
 * contain exactly what you hear. Knob values are applied ~20 ms ahead of the
 * audio clock; select/toggle params switch at the scene boundary.
 * ========================================================================== */
/** Value of lane L inside scene `a` (interpolated in the knob's own curve space). */
function laneValueAt(L, a, p) {
  let prev = L.home;
  for (let j = 0; j < a.k; j++) { const v = L.vals[song.scenes[j].id]; if (v !== undefined) prev = v; }
  const own = L.vals[a.s.id];
  if (own === undefined) return prev;
  if (a.s.sweep && p.k === 'knob' && typeof own === 'number' && typeof prev === 'number')
    return n2p(p, lerp(p2n(p, prev), p2n(p, own), a.frac));
  return own;
}
function songAutomate(T, time) {
  if (!song.on || !song.scenes.length || !song.lanes.length || !T.playing) return;
  const a = song.sceneAt(T.beatAt(time));
  if (!a) return;
  const byId = new Map(modules.map(m => [m.id, m]));
  const tNow = performance.now();
  for (const L of song.lanes) {
    const m = byId.get(L.mid), p = m && m.params[L.pid];
    if (!p) continue;
    if (!HEADLESS && p._touch && tNow - p._touch < 1200) continue;   // the user is holding this knob
    let v = laneValueAt(L, a, p);
    if (p.k === 'knob') { v = +v; if (!isFinite(v)) continue; v = clamp(v, p.min, p.max); }
    else if (p.k === 'select' && !p.opts.includes(v)) continue;
    if (p.value === v) continue;
    p.value = v; p.apply();
    if (!HEADLESS) p.render();
  }
}
/** Schedule STUTTER fills that start inside [t, ahead]. */
function songFills(T, t, ahead) {
  if (!song.on || !song.scenes.length || !T.playing) return;
  const done = T._fills || (T._fills = new Set());
  const b0 = T.beatAt(t) - 1e-6, b1 = T.beatAt(ahead);
  song.scenes.forEach((s, k) => {
    if (!s.fx.stutter) return;
    const end = song.starts[k + 1] * 4, fs = end - (s.bars >= 8 ? 2 : 1);
    if (fs < b0 || fs >= b1) return;
    const key = s.id + '@' + fs;
    if (done.has(key)) return;
    done.add(key);
    const ts = T.timeAt(fs), te = T.timeAt(end);
    for (const m of modules) if (m.type === 'stutter' && m.engage) m.engage(ts, te - ts);
  });
}
/** Position readout suffix: the scene under the playhead. */
function songSceneName(beat) {
  if (!song.on || !song.scenes.length) return '';
  const a = song.sceneAt(beat);
  return a ? a.s.name : '';
}


/* ===== BLOCK: CAPTURE — turning a knob writes into the selected scene ===== */
let captureHint = false;
function songCapture(p, before) {
  if (!song.capture || !songUI.isOpen() || song.sel < 0 || !song.scenes[song.sel] || HEADLESS) return;
  if (p.m.ctx !== ENGINE) return;
  const s = song.scenes[song.sel], key = p.m.id + '.' + p.id;
  const snapBefore = song.snapshot();
  let L = song.lanes.find(x => x.key === key);
  if (!L) {
    if (song.lanes.length >= MAX_LANES) { toast('automation lane limit reached'); return; }
    L = makeLane(key, before); song.lanes.push(L);
  }
  if (L.vals[s.id] === p.value) return;
  L.vals[s.id] = p.value;
  song.touch();
  songUI.flash(key);
  history.record({
    label: 'automate ' + p.label, key: 'cap:' + key + ':' + s.id,
    before: snapBefore, after: song.snapshot(),
    merge(n) { this.after = n.after; },
    undo() { song.restore(this.before); }, redo() { song.restore(this.after); }
  });
  if (!captureHint) {
    captureHint = true;
    toast('● recorded into “' + s.name + '” — knobs you turn now shape this scene');
  }
}


/* ===== BLOCK: PATTERN VARIATIONS ============================================
 * Musical mutations of a pattern into a free bank (drop 2, "vary" button).
 * Seeded, so "make song" gives the same song for the same rack and seed.
 * ========================================================================== */
function rng(seed) {                              // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1);
                 t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Copy bank `from` of SEQ sq into a free bank with role-aware variation. Returns the new bank or `from`. */
function varyPattern(sq, from, role, R) {
  const st = sq.state;
  let to = -1;
  for (let b = 0; b < SEQ_BANKS; b++) if (b !== from && sq.isDefaultBank(st.banks[b])) { to = b; break; }
  if (to < 0) return from;
  const L = Math.round(sq.params.len.value);
  const src = st.banks[from], dst = st.banks[to];
  src.forEach((s, i) => Object.assign(dst[i], s));
  const on = dst.slice(0, L).filter(s => s.on);
  if (role === 'hat') {                                     // busier, accented, a ratchet or two
    for (let i = 0; i < L; i++) if (!dst[i].on && R() < .35) Object.assign(dst[i], { on: true, vel: .35 + R() * .3 });
    for (let k = 0; k < 2; k++) { const s = dst[Math.floor(R() * L)]; if (s.on) s.ratch = 2; }
  } else if (role === 'snare' || role === 'perc') {        // ghost notes
    for (let k = 0; k < 3; k++) { const i = Math.floor(R() * L); if (!dst[i].on) Object.assign(dst[i], { on: true, vel: .3 }); }
  } else if (role === 'kick') {                            // a pickup into the next bar
    const i = L - 2; if (i > 0 && !dst[i].on) Object.assign(dst[i], { on: true, vel: .8 });
  } else if (role === 'bass' || role === 'lead' || role === 'chords') {
    on.forEach(s => {
      const r = R();
      if (r < .18) s.note = clamp(s.note + 12, 0, 24);          // octave jump
      else if (r < .34) s.note = clamp(s.note + (R() < .5 ? 3 : 5), 0, 24);
      else if (r < .42) s.slide = 1;
    });
    if (role !== 'chords') for (let k = 0; k < 2; k++) {       // a couple of extra notes
      const i = Math.floor(R() * L); if (!dst[i].on) Object.assign(dst[i], { on: true, note: on.length ? on[Math.floor(R() * on.length)].note : 0, vel: .75 });
    }
  }
  sq.refreshUI();
  return to;
}


/* ===== BLOCK: MAKE SONG — one loop → a full arrangement =====================
 * Reads the rack (track roles, filters, reverbs, echoes, outputs, stutters) and
 * writes ordinary, editable scenes + automation lanes. Everything it does can
 * be changed afterwards; undo removes it in one step.
 * ========================================================================== */
const SONG_SIZES = {
  short:  { intro: 4,  build: 4, drop: 8,  break: 4,  drop2: 8,  outro: 4 },
  medium: { intro: 8,  build: 8, drop: 16, break: 8,  drop2: 16, outro: 8 },
  long:   { intro: 16, build: 8, drop: 16, break: 16, drop2: 32, outro: 16 }
};
function makeSong(style = 'club', size = 'medium', seed = 1) {
  const R = rng(seed * 7919 + modules.length);
  const Z = SONG_SIZES[size] || SONG_SIZES.medium;
  const seqs = modules.filter(m => m.type === 'seq');
  const role = new Map(seqs.map(m => [m.id, seqRole(m)]));
  const is = (id, ...r) => r.includes(role.get(id));
  const base = new Map(seqs.map(m => [m.id, m.state.bank]));
  const hasStutter = modules.some(m => m.type === 'stutter');
  history.run('make song', () => {
    /* variation patterns for the second drop */
    const vary = new Map();
    seqs.forEach(m => {
      const r = role.get(m.id); if (r === 'other') return;
      const ed = stateEditor(m);
      vary.set(m.id, varyPattern(m, base.get(m.id), r, R));
      ed.commit('vary pattern');
    });
    songEdit('make song', () => {
      song.scenes = []; song.lanes = []; song.sid = 1; song.loopScene = null;
      const mk = (kind, name, bars, pick, opt = {}) => {
        const seq = {};
        seqs.forEach(m => { const b = pick(m.id); seq[m.id] = b == null ? -1 : b; });
        const s = { id: song.newId(), name, kind, bars, sweep: !!opt.sweep,
                    fx: { roll: !!opt.roll, gap: !!opt.gap, stutter: !!opt.stutter && hasStutter }, seq };
        song.scenes.push(s);
        return s;
      };
      const B = id => base.get(id), V = id => vary.get(id);
      /* "music" carries intros and breaks; a rack with only bass + drums lets the bass do it
         (its tone is pulled back by the automation below, so it still feels like a break) */
      const melodic = seqs.some(m => is(m.id, 'lead', 'chords', 'other'));
      const music = id => is(id, 'lead', 'chords', 'perc', 'other') || (!melodic && is(id, 'bass'));
      let sc;
      if (style === 'flow') {
        sc = {
          intro:  mk('intro', 'Intro', Z.intro, id => (is(id, 'hat') || music(id)) ? B(id) : null, { sweep: true }),
          main:   mk('verse', 'Main', Z.drop, B, { sweep: true }),
          brk:    mk('break', 'Break', Z.break, id => music(id) ? B(id) : null),
          main2:  mk('drop', 'Main 2', Z.drop2, id => V(id), { sweep: true }),
          outro:  mk('outro', 'Outro', Z.outro, id => (is(id, 'kick', 'hat') || music(id)) ? B(id) : null, { sweep: true })
        };
      } else {
        sc = {
          intro:  mk('intro', 'Intro', Z.intro, id => (is(id, 'kick', 'hat', 'perc') || (melodic && music(id))) ? B(id) : null),
          build:  mk('build', 'Build', Z.build, id => (is(id, 'bass') && melodic) ? null : B(id), { sweep: true, roll: true, gap: true }),
          drop:   mk('drop', 'Drop', Z.drop, B),
          brk:    mk('break', 'Break', Z.break, id => (music(id) || is(id, 'hat')) ? B(id) : null),
          build2: mk('build', 'Build 2', Z.build, id => is(id, 'kick') || (is(id, 'bass') && melodic) ? null : B(id),
                     { sweep: true, roll: true, gap: true, stutter: true }),
          drop2:  mk('drop', 'Drop 2', Z.drop2, V),
          outro:  mk('outro', 'Outro', Z.outro, id => is(id, 'kick', 'hat') || music(id) ? B(id) : null, { sweep: true })
        };
      }
      /* automation: filters breathe, space opens in the break, the end fades */
      const lane = (m, pid, map) => {
        const p = m.params[pid]; if (!p || song.lanes.length >= MAX_LANES) return;
        const L = makeLane(m.id + '.' + pid, p.value);
        for (const k in map) if (sc[k] && map[k] !== undefined) L.vals[sc[k].id] = map[k];
        song.lanes.push(L);
      };
      const at = (p, d) => n2p(p, clamp(p2n(p, p.value) + d, 0, 1));
      for (const m of modules) {
        const P = m.params;
        if (m.type === 'filter') {
          const p = P.freq, home = p.value;
          lane(m, 'freq', style === 'flow'
            ? { intro: at(p, -.3), main: home, brk: at(p, -.22), main2: home, outro: at(p, -.35) }
            : { intro: at(p, -.35), build: home, drop: home, brk: at(p, -.25), build2: home, drop2: home, outro: at(p, -.4) });
        }
        if (m.type === 'rev') {
          const p = P.mix, home = p.value;
          lane(m, 'mix', { intro: Math.min(1, home + .15), main: home, drop: home, brk: Math.min(1, home + .25),
                           drop2: home, main2: home, outro: Math.min(1, home + .15) });
        }
        if (m.type === 'echo') { const home = P.mix.value; lane(m, 'mix', { brk: Math.min(1, home + .2), drop: home, main: home, drop2: home, main2: home }); }
        /* brightness / energy controls beyond FILTER: darker and thinner outside the drops */
        const bright = (pid, dIntro, dBreak) => {
          const p = P[pid]; if (!p) return;
          const home = p.value;
          lane(m, pid, style === 'flow'
            ? { intro: at(p, dIntro), main: home, brk: at(p, dBreak), main2: home, outro: at(p, dIntro) }
            : { intro: at(p, dIntro), build: home, drop: home, brk: at(p, dBreak), build2: home, drop2: home, outro: at(p, dIntro) });
        };
        if (m.type === 'poly')  bright('cut', -.3, -.2);
        if (m.type === 'growl') bright('morph', -.3, -.22);
        if (m.type === 'smash') bright('depth', -.35, -.3);
        if (m.type === 'shift') { const home = P.mix.value; lane(m, 'mix', { brk: Math.min(1, home + .3), drop: home, main: home, drop2: home, main2: home }); }
        if (m.type === 'stutter' && P.chance.value > 0)
          lane(m, 'chance', { intro: 0, build: 0, drop: P.chance.value, brk: 0, build2: 0, drop2: P.chance.value, outro: 0, main: P.chance.value, main2: P.chance.value });
        if (m.type === 'out') {                                    // energy: softer intro + break, fade out
          const home = P.gain.value;
          lane(m, 'gain', style === 'flow'
            ? { intro: home * .85, main: home, brk: home * .78, main2: home, outro: 0 }
            : { intro: home * .85, build: home, drop: home, brk: home * .78, build2: home, drop2: home, outro: 0 });
        }
      }
      song.on = true; song.loop = false; song.sel = 0;
    });
  });
  songUI.open(true);
  toast('✨ ' + song.scenes.length + ' scenes · ' + song.total() + ' bars — press ▶ to hear your song');
}

/* ===== BLOCK: SONG PANEL (scene timeline) ===================================
 *   header     ▶ from start · song mode · loop · ✨ make song (style, length, 🎲)
 *              · + scene · ● capture · length/time · zoom
 *   inspector  the selected scene: name · type · bars · sweep · fills · loop · vary
 *   timeline   ruler (click = seek) · SCENES strip (click select+jump, drag = move,
 *              edge = resize, dbl-click = rename) · one row per SEQ (click = on/off,
 *              drag = paint, letter chip = pattern) · one row per automation lane
 *              (drag = set the value in that scene, dbl-click = back to "hold")
 * ========================================================================== */
const songUI = (() => {
  const root = h('div'); root.id = 'song';
  stage.appendChild(root);
  ['pointerdown', 'wheel', 'dblclick'].forEach(ev => root.addEventListener(ev, e => e.stopPropagation()));
  let LW = 168;                                                  // label column: 168 px, 104 px on phones (CSS --labw)
  const labw = () => LW;
  const ui = { zoom: 16, autoZoom: true, style: 'club', size: 'medium', seed: 1 };
  let sig = '', ph = null, scroll = null, content = null, flashKey = null, flashT = 0, playK = -1;
  const seqs = () => modules.filter(m => m.type === 'seq');
  const title = m => m.el.querySelector('.ttl').textContent;
  const fmtDur = bars => { const s = Math.round(bars * 4 * 60 / transport.bpm); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  /* ---------------- header ---------------- */
  const head = h('div', 'sg-head');
  const btn = (txt, tip, fn, cls = 'tg') => { const b = ht('button', cls, txt); b.title = tip; b.onclick = fn; return b; };
  const bPlay = btn('▶ from start', 'play the song from the first scene', () => { transport.stop(true); transport.seek(0); transport.play(0); });
  const bSong = btn('song mode', 'ON: scenes control the rack. OFF: patterns play as a loop', () => songEdit('song mode', () => { song.on = !song.on; }));
  const bLoop = btn('⟲ loop', 'loop the whole song', () => songEdit('loop', () => { song.loop = !song.loop; }));
  const selStyle = h('select', 'sel2');
  [['club', 'club: intro · build · drop · break · build · drop 2 · outro'], ['flow', 'flow: intro · main · break · main 2 · outro']]
    .forEach(([v, t]) => { const o = h('option'); o.value = v; o.textContent = v; o.title = t; selStyle.appendChild(o); });
  selStyle.title = 'arrangement style';
  selStyle.onchange = () => { ui.style = selStyle.value; };
  const selSize = h('select', 'sel2');
  [['short', 'short'], ['medium', 'medium'], ['long', 'long']].forEach(([v, t]) => { const o = h('option'); o.value = v; o.textContent = t; selSize.appendChild(o); });
  selSize.value = 'medium'; selSize.title = 'song length';
  selSize.onchange = () => { ui.size = selSize.value; };
  const bMake = btn('✨ make song', 'turn the current loop into a full arrangement (one undo step)', async () => {
    if (song.scenes.length && !await uiConfirm('Replace the current arrangement with a new one?', { ok: 'Replace' })) return;
    makeSong(ui.style, ui.size, ui.seed); ui.autoZoom = true;
  }, 'tg sg-make');
  const bReroll = btn('🎲', 'another variation of the same song', () => { ui.seed++; makeSong(ui.style, ui.size, ui.seed); ui.autoZoom = true; });
  const bAdd = btn('+ scene', 'add a scene after the selected one (copies it)', () => addScene());
  const bCap = btn('● capture', 'ON: knobs you turn are recorded into the selected scene', () => { song.capture = !song.capture; syncHead(); });
  const info = ht('span', 'sg-info', '');
  const zoom = h('input'); zoom.type = 'range'; zoom.min = 4; zoom.max = 64; zoom.value = ui.zoom; zoom.className = 'sg-zoom';
  zoom.title = 'zoom';
  zoom.oninput = () => { ui.zoom = +zoom.value; ui.autoZoom = false; };
  const bClose = btn('✕', 'close (S)', () => toggle());
  const spacer = h('span'); spacer.style.flex = '1';
  head.append(ht('span', 'sg-title', 'SONG'), bPlay, bSong, bLoop, h('span', 'sg-sep'),
              bMake, selStyle, selSize, bReroll, bAdd, h('span', 'sg-sep'), bCap, spacer, info, zoom, bClose);

  /* ---------------- scene inspector ---------------- */
  const insp = h('div', 'sg-insp');
  const iName = h('input', 'sg-name'); iName.maxLength = 24; iName.spellcheck = false;
  iName.onchange = () => renameScene(song.sel, iName.value);
  iName.onkeydown = e => { if (e.key === 'Enter') iName.blur(); };
  const iKind = h('select', 'sel2');
  SCENE_KIND_LIST.forEach(k => { const o = h('option'); o.value = k; o.textContent = SCENE_KINDS[k].label; iKind.appendChild(o); });
  iKind.onchange = () => songEdit('scene type', () => { const s = song.scenes[song.sel]; if (s) s.kind = iKind.value; });
  const bMinus = btn('−', 'shorter (Shift = halve)', e => setBars(song.sel, e.shiftKey ? 'half' : -1));
  const iBars = ht('span', 'sg-bars', '');
  const bPlus = btn('+', 'longer (Shift = double)', e => setBars(song.sel, e.shiftKey ? 'double' : 1));
  const flag = (txt, tip, get, set) => { const b = btn(txt, tip, () => songEdit(tip, () => { const s = song.scenes[song.sel]; if (s) set(s, !get(s)); })); b._get = get; return b; };
  const bSweep = flag('↗ sweep', 'knob values glide into this scene over its whole length (builds, fades)', s => s.sweep, (s, v) => { s.sweep = v; });
  const bRoll = flag('▸▸ roll', 'snare roll in the last bar', s => s.fx.roll, (s, v) => { s.fx.roll = v; });
  const bGap = flag('‖ gap', 'silence on the last beat — the breath before a drop', s => s.fx.gap, (s, v) => { s.fx.gap = v; });
  const bStut = flag('≋ stutter', 'STUTTER modules engage at the end of the scene', s => s.fx.stutter, (s, v) => { s.fx.stutter = v; });
  const bLoopS = btn('⟳ loop scene', 'loop just this scene while you work on it', () => {
    const s = song.scenes[song.sel]; if (!s) return;
    song.loopScene = song.loopScene === s.id ? null : s.id; song.touch();
    if (song.loopScene && !transport.playing) { transport.seek(song.starts[song.sel] * 4); }
  });
  const bVary = btn('✦ vary', 'give this scene fresh variations of its patterns', () => varyScene(song.sel));
  const bDup = btn('duplicate', 'duplicate this scene', () => addScene(true));
  const bDel = btn('delete', 'delete this scene', () => delScene(song.sel), 'tg sg-del');
  insp.append(iName, iKind, ht('span', 'lbl', 'bars'), bMinus, iBars, bPlus, h('span', 'sg-sep'),
              bSweep, bRoll, bGap, bStut, h('span', 'sg-sep'), bLoopS, bVary, bDup, bDel);

  const body = h('div', 'sg-body2');
  root.append(head, insp, body);

  function syncHead() {
    bSong.classList.toggle('on', song.on);
    bLoop.classList.toggle('on', song.loop);
    bCap.classList.toggle('on', song.capture);
    bCap.classList.toggle('rec', song.capture && song.sel >= 0);
    bStut.disabled = !modules.some(m => m.type === 'stutter');
    const n = song.scenes.length;
    info.textContent = n ? n + ' scenes · ' + song.total() + ' bars · ' + fmtDur(song.total()) : '';
    const s = song.scenes[song.sel];
    insp.style.display = s ? '' : 'none';
    root.classList.toggle('sg-off', !song.on);
    if (!s) return;
    if (document.activeElement !== iName) iName.value = s.name;
    iName.style.borderColor = SCENE_KINDS[s.kind].color;
    iKind.value = s.kind;
    iBars.textContent = s.bars;
    [bSweep, bRoll, bGap, bStut].forEach(b => b.classList.toggle('on', !!b._get(s)));
    bLoopS.classList.toggle('on', song.loopScene === s.id);
  }

  /* ---------------- scene operations (all undoable) ---------------- */
  function snapSeq() {                              // every SEQ's current pattern, explicitly
    const seq = {}; seqs().forEach(m => { seq[m.id] = m.state.bank; }); return seq;
  }
  function addScene(dup) {
    if (song.scenes.length >= MAX_SCENES) return toast('scene limit reached');
    songEdit(dup ? 'duplicate scene' : 'add scene', () => {
      const src = song.scenes[song.sel];
      const s = src
        ? { ...JSON.parse(JSON.stringify(src)), id: song.newId(), name: dup ? src.name + ' 2' : 'Scene ' + (song.scenes.length + 1) }
        : { id: song.newId(), name: 'Scene 1', kind: 'verse', bars: 8, sweep: false, fx: { roll: false, gap: false, stutter: false }, seq: snapSeq() };
      if (src && !dup) { s.kind = 'verse'; s.sweep = false; s.fx = { roll: false, gap: false, stutter: false }; }
      if (src && dup) song.lanes.forEach(L => { if (L.vals[src.id] !== undefined) L.vals[s.id] = L.vals[src.id]; });
      const at = src ? song.sel + 1 : song.scenes.length;
      song.scenes.splice(at, 0, s);
      song.sel = at;
      if (song.scenes.length === 1) song.on = true;
    });
  }
  function delScene(k) {
    const s = song.scenes[k]; if (!s) return;
    songEdit('delete scene', () => {
      song.scenes.splice(k, 1);
      song.lanes.forEach(L => { delete L.vals[s.id]; });
      song.sel = Math.min(k, song.scenes.length - 1);
    });
  }
  function renameScene(k, name) {
    const s = song.scenes[k]; if (!s) return;
    name = String(name).trim().slice(0, 24); if (!name || name === s.name) return syncHead();
    songEdit('rename scene', () => { s.name = name; });
  }
  function setBars(k, d) {
    const s = song.scenes[k]; if (!s) return;
    const nb = d === 'half' ? Math.max(1, Math.round(s.bars / 2)) : d === 'double' ? s.bars * 2 : s.bars + d;
    songEdit('scene length', () => { s.bars = clamp(nb, 1, MAX_SCENE_BARS); });
  }
  function moveScene(from, to) {
    if (from === to || to < 0) return;
    songEdit('move scene', () => {
      const [s] = song.scenes.splice(from, 1);
      song.scenes.splice(to, 0, s);
      song.sel = to;
    });
  }
  function varyScene(k) {
    const s = song.scenes[k]; if (!s) return;
    const R = rng(Date.now() & 0xffff);
    history.run('vary scene', () => {
      const nb = {};
      seqs().forEach(m => {
        const b = s.seq[m.id] == null ? m.state.bank : s.seq[m.id];
        if (b < 0) return;
        const ed = stateEditor(m);
        nb[m.id] = varyPattern(m, b, seqRole(m), R);
        ed.commit('vary pattern');
      });
      songEdit('vary scene', () => { Object.assign(s.seq, nb); });
    });
    toast('✦ “' + s.name + '” got fresh pattern variations');
  }
  function selectScene(k, seek = true) {
    song.sel = k;
    if (song.loopScene) song.loopScene = song.scenes[k].id;   // the loop follows the selection
    song.touch();
    if (seek) transport.seek(song.starts[k] * 4);
  }

  /* ---------------- timeline ---------------- */
  function renderGrid() {
    LW = parseInt(getComputedStyle(root).getPropertyValue('--labw')) || 168;
    body.innerHTML = '';
    const S = song.scenes, list = seqs();
    if (!S.length) {                               // empty state: one click to a song
      const e = h('div', 'sg-empty');
      e.append(ht('div', 'sg-empty-t', 'Turn your loop into a song'),
               ht('div', 'sg-empty-s', 'Make Song reads your rack — drums, bass, leads, filters, effects — and writes a full ' +
                  'arrangement with builds, drops, breaks, fills and an ending. Or start with one scene and shape it yourself: ' +
                  'select a scene, turn knobs, and the scene remembers them.'));
      const row = h('div', 'sg-empty-b');
      row.append(btn('✨ Make song', 'build a full arrangement from this loop', () => { makeSong(ui.style, ui.size, ui.seed); ui.autoZoom = true; }, 'tg sg-make big'),
                 btn('+ first scene from this loop', 'one scene with the patterns playing now', () => addScene()));
      e.appendChild(row);
      body.appendChild(e);
      ph = null; return;
    }
    const total = song.total();
    if (ui.autoZoom) {
      const w = (body.clientWidth || 900) - labw() - 24;
      ui.zoom = clamp(Math.floor(w / total), 4, 64); zoom.value = ui.zoom;
    }
    const z = ui.zoom, W = total * z;
    scroll = h('div', 'sg-scroll2');
    content = h('div', 'sg-content'); content.style.width = (labw() + W + 12) + 'px';
    const row = (cls, label, lcls) => {
      const r = h('div', 'sg-r ' + cls), l = h('div', 'sg-lab ' + (lcls || ''));
      if (label != null) l.append(...(Array.isArray(label) ? label : [ht('span', null, label)]));
      const a = h('div', 'sg-area'); a.style.width = W + 'px';
      r.append(l, a); content.appendChild(r); return { r, l, a };
    };
    /* ruler */
    const ru = row('sg-ruler2', '');
    const every = z >= 24 ? 1 : z >= 12 ? 2 : z >= 6 ? 4 : 8;
    for (let b = 0; b < total; b += every) { const s = ht('span', null, String(b + 1)); s.style.left = b * z + 'px'; ru.a.appendChild(s); }
    ru.a.addEventListener('pointerdown', e => {
      const r = ru.a.getBoundingClientRect();
      transport.seek(clamp(Math.floor((e.clientX - r.left) / z), 0, total - 1) * 4);
    });
    /* scenes strip */
    const sr = row('sg-scenes', 'SCENES', 'sg-hdr');
    S.forEach((s, k) => sr.a.appendChild(sceneEl(s, k, z)));
    indEl = h('div', 'sg-ins'); sr.a.appendChild(indEl);              // drop indicator for reordering
    /* track rows */
    if (list.length) row('sg-div', 'PATTERNS', 'sg-hdr');
    list.forEach(m => {
      const role = seqRole(m);
      const lab = [ht('span', 'sg-role', ROLE_ICON[role]), ht('span', 'sg-tn', title(m)), ht('span', 'sg-rn', role)];
      const tr = row('sg-track', lab);
      const col = ROLE_COLOR[role];
      tr.l.style.setProperty('--mc', col);
      S.forEach((s, k) => tr.a.appendChild(cellEl(m, s, k, z, col)));
    });
    /* automation rows */
    const lanes = song.lanes.filter(L => { const m = modById(L.mid); return m && m.params[L.pid]; });
    row('sg-div', 'AUTOMATION', 'sg-hdr');
    lanes.forEach(L => laneRow(L, row, z, W));
    const hint = row('sg-hint', '');
    hint.a.appendChild(ht('span', 'sg-hinttxt', song.capture
      ? '● capture is on — select a scene and turn any knob to automate it'
      : 'turn on ● capture, select a scene and turn any knob to automate it'));
    ph = h('div', 'sg-ph2'); content.appendChild(ph);
    scroll.appendChild(content); body.appendChild(scroll);
  }

  function sceneEl(s, k, z) {
    const K = SCENE_KINDS[s.kind], d = h('div', 'sg-scene' + (k === song.sel ? ' sel' : ''));
    d.style.cssText = `left:${song.starts[k] * z + 1}px;width:${s.bars * z - 2}px;--kc:${K.color}`;
    const nm = ht('div', 'sg-sn', s.name);
    const icons = (s.sweep ? '↗' : '') + (s.fx.roll ? ' ▸▸' : '') + (s.fx.gap ? ' ‖' : '') + (s.fx.stutter ? ' ≋' : '');
    const meta = ht('div', 'sg-sm', s.bars + (s.bars * z > 60 ? ' bars' : '') + (icons ? ' · ' + icons : ''));
    const rh = h('div', 'sg-rh');
    d.append(nm, meta, rh);
    d.title = s.name + ' — ' + s.bars + ' bars. Click: select & jump · drag: move · edge: length · double-click: rename';
    if (song.loopScene === s.id) d.classList.add('looped');
    d.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const x0 = e.clientX, bars0 = s.bars, resize = e.target === rh;
      let moved = false, target = k;
      d.setPointerCapture(e.pointerId);
      const mv = ev => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < 5) return;
        moved = true;
        if (resize) {
          const nb = clamp(Math.round(bars0 + dx / z), 1, MAX_SCENE_BARS);
          d.style.width = nb * z - 2 + 'px'; meta.textContent = nb + ' bars';
          d._nb = nb;
        } else {
          d.classList.add('drag'); d.style.transform = `translateX(${dx}px)`;
          const cx = song.starts[k] * z + s.bars * z / 2 + dx;             // reorder by centre position
          target = 0;
          for (let j = 0; j < song.scenes.length; j++) if (j !== k && cx > song.starts[j] * z + song.scenes[j].bars * z / 2) target++;
          indEl.style.display = 'block';
          const gapAt = target >= song.scenes.length - 1 ? song.total() : song.starts[target + (target > k ? 1 : 0)];
          indEl.style.left = gapAt * z - 1 + 'px';
        }
      };
      const up = () => {
        d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up);
        indEl.style.display = 'none';
        if (!moved) return selectScene(k);
        if (resize && d._nb) songEdit('scene length', () => { s.bars = d._nb; });
        else if (!resize) { d.style.transform = ''; moveScene(k, target); }
      };
      d.addEventListener('pointermove', mv); d.addEventListener('pointerup', up);
    });
    d.addEventListener('dblclick', e => {
      e.stopPropagation();
      nm.contentEditable = 'true'; nm.focus();
      document.getSelection().selectAllChildren(nm);
      const done = () => { nm.contentEditable = 'false'; renameScene(k, nm.textContent); };
      nm.addEventListener('blur', done, { once: true });
      nm.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); nm.blur(); } });
    });
    return d;
  }
  let indEl = null;

  /* a pattern cell: on/off + letter chip + miniature of the pattern */
  let paint = null;
  function cellEl(m, s, k, z, col) {
    const v = s.seq[m.id], live = v == null, on = live || v >= 0;
    const bank = live ? m.state.bank : v;
    const c = h('div', 'sg-cell' + (on ? ' on' : '') + (live ? ' live' : ''));
    c.style.cssText = `left:${song.starts[k] * z + 2}px;width:${s.bars * z - 4}px;--mc:${col}`;
    if (on) {
      const chip = ht('span', 'sg-chip', 'ABCDEFGH'[bank]);
      chip.title = 'pattern ' + 'ABCDEFGH'[bank] + ' — click: next pattern · Shift: previous';
      chip.addEventListener('pointerdown', e => {
        e.stopPropagation();
        const dir = e.shiftKey ? -1 : 1;
        const used = [...Array(SEQ_BANKS).keys()].filter(b => !m.isDefaultBank(m.state.banks[b]));
        const firstEmpty = [...Array(SEQ_BANKS).keys()].find(b => m.isDefaultBank(m.state.banks[b]));
        const cycle = [...used, ...(firstEmpty != null ? [firstEmpty] : [])].sort((a, b) => a - b);
        const i = cycle.indexOf(bank), nb = cycle[(i + dir + cycle.length) % cycle.length];
        songEdit('scene pattern', () => { s.seq[m.id] = nb; });
        if (!transport.playing) m.setBank(nb);                          // show it on the SEQ to edit
      });
      c.appendChild(chip);
      if (s.bars * z > 34) {
        const cv = h('canvas', 'sg-mini'), w = Math.max(8, s.bars * z - 34), hh = 16, r = devicePixelRatio;
        cv.width = w * r; cv.height = hh * r; cv.style.width = w + 'px'; cv.style.height = hh + 'px';
        const g = cv.getContext('2d'); g.scale(r, r);
        const steps = m.state.banks[bank], L = Math.round(m.params.len.value), sw = w / L;
        g.fillStyle = col;
        for (let i = 0; i < L; i++) if (steps[i].on) {
          const ht_ = 3 + steps[i].note / 24 * 11;
          g.globalAlpha = .45 + steps[i].vel * .55;
          g.fillRect(i * sw + .5, hh - ht_, Math.max(1, sw - 1), ht_);
        }
        c.appendChild(cv);
      }
    }
    c.title = (on ? 'playing ' + (live ? 'its selected pattern' : 'pattern ' + 'ABCDEFGH'[bank]) : 'silent') + ' in “' + s.name + '” — click: on/off · drag: paint';
    c.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const turnOn = !on;
      paint = { m, turnOn, done: new Set([s.id]), before: song.snapshot() };
      apply(s);
      function apply(sc) {
        if (turnOn) { const prev = [...song.scenes].reverse().find(x => x.seq[m.id] >= 0); sc.seq[m.id] = prev ? prev.seq[m.id] : m.state.bank; }
        else sc.seq[m.id] = -1;
      }
      const mv = ev => {
        const el = document.elementFromPoint(ev.clientX, ev.clientY), cell = el && el.closest('.sg-cell');
        if (!cell || !cell._s || cell._m !== m || paint.done.has(cell._s.id)) return;
        paint.done.add(cell._s.id); apply(cell._s);
        cell.classList.toggle('on', turnOn); cell.classList.remove('live');
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        songCommit('scene parts', paint.before); paint = null;
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    c._s = s; c._m = m;
    return c;
  }

  /* an automation lane: one canvas, drawn per scene */
  function laneRow(L, row, z, W) {
    const m = modById(L.mid), p = m.params[L.pid];
    const xb = ht('button', 'sg-x', '✕'); xb.title = 'remove this automation';
    xb.onclick = () => songEdit('remove automation', () => { song.lanes = song.lanes.filter(x => x !== L); });
    const val = ht('span', 'sg-lv', '');
    const r = row('sg-lane' + (flashKey === L.key && performance.now() - flashT < 900 ? ' flash' : ''),
                  [ht('span', 'sg-tn', title(m)), ht('span', 'sg-pn', p.label), val, xb]);
    r.l.style.setProperty('--mc', m.def.color);
    const H = 34, cv = h('canvas', 'sg-lc'), rr = devicePixelRatio;
    cv.width = Math.max(1, W * rr); cv.height = H * rr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    r.a.appendChild(cv);
    const g = cv.getContext('2d'); g.scale(rr, rr);
    const norm = v => p.k === 'knob' ? p2n(p, +v) : p.k === 'toggle' ? (v ? 1 : 0) : Math.max(0, p.opts.indexOf(v)) / Math.max(1, p.opts.length - 1);
    const Y = n => H - 4 - n * (H - 8);
    const draw = () => {
      g.clearRect(0, 0, W, H);
      let prev = L.home;
      song.scenes.forEach((s, k) => {
        const x0 = song.starts[k] * z, x1 = song.starts[k + 1] * z, own = L.vals[s.id];
        const a = norm(prev), b = own === undefined ? a : norm(own);
        const sweep = s.sweep && own !== undefined && p.k === 'knob';
        if (k === song.sel) { g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x0, 0, x1 - x0, H); }
        g.beginPath(); g.moveTo(x0, Y(sweep ? a : b)); g.lineTo(x1, Y(b)); g.lineTo(x1, H); g.lineTo(x0, H); g.closePath();
        g.fillStyle = FXV.rgba(m.def.color, own === undefined ? .06 : .18); g.fill();
        g.beginPath(); g.moveTo(x0, Y(sweep ? a : b)); g.lineTo(x1, Y(b));
        g.setLineDash(own === undefined ? [3, 3] : []);
        g.strokeStyle = own === undefined ? FXV.rgba(m.def.color, .45) : m.def.color; g.lineWidth = own === undefined ? 1 : 2; g.stroke();
        g.setLineDash([]);
        if (own !== undefined) { g.fillStyle = '#fff'; g.beginPath(); g.arc(x1 - Math.min(6, (x1 - x0) / 2), Y(b), 2.5, 0, 7); g.fill(); }
        g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(x1 - 1, 0, 1, H);
        if (own !== undefined) prev = own;
      });
      const s = song.scenes[song.sel];
      if (s) {                                                         // value in the selected scene
        let v = L.home; for (let j = 0; j <= song.sel; j++) { const o = L.vals[song.scenes[j].id]; if (o !== undefined) v = o; }
        val.textContent = p.k === 'knob' ? fmtv(p, +v) : String(v);
      }
    };
    draw();
    const sceneAtX = x => { const bar = x / z; for (let k = 0; k < song.scenes.length; k++) if (bar < song.starts[k + 1]) return k; return song.scenes.length - 1; };
    cv.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rc = cv.getBoundingClientRect(), k = sceneAtX(e.clientX - rc.left), s = song.scenes[k];
      const before = song.snapshot();
      cv.setPointerCapture(e.pointerId);
      const set = ev => {
        const n = clamp(1 - (ev.clientY - rc.top - 4) / (H - 8), 0, 1);
        L.vals[s.id] = p.k === 'knob' ? n2p(p, n) : p.k === 'toggle' ? (n > .5 ? 1 : 0) : p.opts[Math.round(n * (p.opts.length - 1))];
        if (song.sel !== k) { song.sel = k; syncHead(); }
        draw();
      };
      set(e);
      const up = () => { cv.removeEventListener('pointermove', set); cv.removeEventListener('pointerup', up); songCommit('automation', before); };
      cv.addEventListener('pointermove', set); cv.addEventListener('pointerup', up);
    });
    cv.addEventListener('dblclick', e => {
      const rc = cv.getBoundingClientRect(), s = song.scenes[sceneAtX(e.clientX - rc.left)];
      songEdit('clear automation', () => { delete L.vals[s.id]; });
    });
  }

  /* ---------------- public API ---------------- */
  function toggle() {
    const open = root.classList.toggle('open');
    $('#songbtn').classList.toggle('on', open);
    sig = '';
  }
  function open(force) { if (!root.classList.contains('open')) toggle(); if (force) sig = ''; }
  function close() { if (root.classList.contains('open')) toggle(); }
  function isOpen() { return root.classList.contains('open'); }
  function flash(key) { flashKey = key; flashT = performance.now(); sig = ''; }
  /** Every animation frame: re-render on change, move the playhead, light the playing scene. */
  function tick() {
    if (!root.classList.contains('open')) return;
    const sg = song.rev + '|' + ui.zoom + '|' + song.sel + '|' + song.capture + '|' + modules.length + '|' +
               seqs().map(m => m.id + m.state.bank + title(m)).join(',') + '|' + (body.clientWidth >> 5) + '|' + LW;
    if (sg !== sig) { sig = sg; syncHead(); renderGrid(); }
    if (ph && song.scenes.length) {
      const beat = transport.beatAt(), x = beat / 4 * ui.zoom;
      ph.style.left = (labw() + x) + 'px';
      if (transport.playing && scroll) {
        const l = scroll.scrollLeft, w = scroll.clientWidth - labw();
        if (x < l || x > l + w - 40) scroll.scrollLeft = Math.max(0, x - 60);
      }
      const a = transport.playing ? song.sceneAt(beat) : null, k = a ? a.k : -1;
      if (k !== playK) {
        playK = k;
        content.querySelectorAll('.sg-scene').forEach((el, i) => el.classList.toggle('play', i === k));
      }
    }
  }
  return { toggle, open, close, isOpen, tick, flash };
})();
