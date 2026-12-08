/* =============================================================================
 * 5 · PATCH STATE & VIEW
 * ==========================================================================*/

const modules = [];            // every live module, in creation order
const conns   = [];            // every live connection

const liveParams = new Set();  // control-rate parameters that need per-frame updates
const tapped     = new Set();  // output jacks with a CV tap analyser attached

let modCount = {};             // per-type counter, used for display names ("OSC 3")
let selMod   = null;           // currently selected module (or null)
let selConn  = null;           // currently selected cable  (or null)
let idc      = 1;              // id counter for modules ('m7') and cables ('c12')

/** Look-ahead window of the event scheduler, in seconds. */
const LOOK = 0.12;


/* -----------------------------------------------------------------------------
 * 5.2 · TRANSPORT ↔ MODULE WIRING
 * Modules never subscribe themselves; this one place translates transport
 * events into module hooks.
 * --------------------------------------------------------------------------- */
/** Tell one module where the transport is. `m.locate` wins over legacy `m.reset`. */
/* ===== TRANSPORT ↔ MODULE WIRING ============================================
 * One function wires ANY engine's transport to the modules that belong to it
 * (m.ctx === engine). The live engine and offline renders both use it.
 * ========================================================================== */
/** Tell one module where the transport is. m.locate wins over legacy m.reset. */
function locateModule(m, beat, time) {
  if (m.locate)     m.locate(beat, time);
  else if (m.reset) m.reset(time);
}
/** Phase-lock a module created mid-playback (add, paste, undo…). Idempotent. */
function syncToTransport(m) {
  const T = m.ctx.transport;
  if (!T.playing || !(m.locate || m.reset)) return;
  const t = m.ctx.now() + 0.02;
  locateModule(m, T.beatAt(t), t);
}
function wireTransport(engine) {
  const T = engine.transport;
  const mine = () => modules.filter(m => m.ctx === engine);
  const locateAll = ({ beat, time }) => { if (time != null) mine().forEach(m => locateModule(m, beat, time)); };
  /** Drop events already scheduled beyond `t` (look-ahead must never leak past Stop/seek). */
  const cancelAll = t => mine().forEach(m => { if (m.cancelAfter) { try { m.cancelAfter(t); } catch (e) {} } });
  T.on('play', locateAll);
  T.on('seek', info => { if (info.time != null) cancelAll(engine.now()); locateAll(info); });
  T.on('loop', info => { T._fills = null; locateAll(info); });   // seamless wrap → sequencers jump to loop start
  T.on('play', () => { T._fills = null; if (engine.master && engine.master.limiter && !engine.offline) engine.master.limiter.port.postMessage('reset'); });
  T.on('seek', () => { T._fills = null; });
  T.on('stop',  ({ rewind }) => { cancelAll(engine.now()); mine().forEach(m => m.onStop && m.onStop(rewind)); });
  T.on('tempo', () => mine().forEach(m => m.setT && m.setT()));
}
wireTransport(ENGINE);

const scene  = $('#scene');
const stage  = $('#stage');
const wlayer = $('#wlayer');

/* ===== RACK CONTEXT ==========================================================
 * Normally: modules are built on ENGINE and shown on the stage.
 * During an offline render (SECTION 21) these three are swapped so a hidden copy of
 * the rack can be built on another engine without touching the visible one.
 * ========================================================================== */
let RACK_ENGINE = ENGINE;     // engine given to new modules as m.ctx
let RACK_HOST   = scene;      // DOM parent for new modules
let HEADLESS    = false;      // true = no DOM cables, no draw loop, no live scheduler

/** Canvas pan/zoom. Scene transform = translate(view.x,view.y) scale(view.z). */
const view = { x: 0, y: 0, z: 1, lod: false };

/* Semantic zoom (touch only): zoomed far out, module internals are unreadable and the
   knobs are un-hittable, so modules turn into labelled blocks that can be tapped,
   dragged (long-press) and double-tapped to zoom in — and stop drawing (a big CPU saving). */
const LOD_IN = 0.38, LOD_OUT = 0.44;
function applyView() {
  scene.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  if (UIM.touch) {
    const lod = view.lod ? view.z < LOD_OUT : view.z < LOD_IN;
    if (lod !== !!view.lod) { view.lod = lod; stage.classList.toggle('lod', lod); }
    /* --iz = 1/zoom: lets CSS keep hit areas and labels a constant on-screen size. Set at once while in LOD,
       debounced otherwise (changing it restyles every module, too costly to do on each pinch frame). */
    if (view._iz !== view.z) {
      clearTimeout(view._izT);
      const set = () => { view._iz = view.z; scene.style.setProperty('--iz', (1 / view.z).toFixed(3)); };
      if (lod) set(); else view._izT = setTimeout(set, 140);
    }
  } else if (view.lod) { view.lod = false; stage.classList.remove('lod'); }
}

/** Screen (client) coordinates -> scene/world coordinates. */
function s2w(x, y) {
  const r = stage.getBoundingClientRect();
  return { x: (x - r.left - view.x) / view.z,
           y: (y - r.top  - view.y) / view.z };
}



/* =============================================================================
 * 5.5 · EDIT HISTORY (undo / redo)
 * -----------------------------------------------------------------------------
 * COMMAND SHAPE   { label, undo(), redo(), [key, merge(next)] }
 *   Commands must be written against IDS/REFS (modById, findConnByRef), never
 *   captured module objects: undo re-creates modules with the same id.
 *
 * USING IT
 *   history.record(cmd)          push an already-applied action
 *   history.begin(l)/end()       group everything recorded in between (nestable)
 *   history.run(l, fn)           begin + fn() + end
 *   history.mute(fn)             run without recording
 *   history.replace(l, fn)       whole-rack change (snapshot before/after)
 *   history.undo()/redo()/clear()/onChange(fn)
 * ==========================================================================*/
const history = (() => {
  const MAX = 300;              // maximum undo depth
  const MERGE_MS = 600;         // window for coalescing same-key commands
  const undoS = [], redoS = [], subs = [];
  let group = null, gLabel = '', depth = 0, muted = 0;
  const emit = () => subs.forEach(f => f());
  function push(cmd) {
    cmd.t = performance.now();
    const top = undoS[undoS.length - 1];
    if (cmd.key && top && top.key === cmd.key && cmd.t - top.t < MERGE_MS && top.merge) {
      top.merge(cmd); top.t = cmd.t;                // coalesce (e.g. wheel on a knob)
    } else {
      undoS.push(cmd);
      if (undoS.length > MAX) undoS.shift();
    }
    redoS.length = 0;                               // a new edit kills the redo branch
    emit();
  }
  /** Move one command between stacks, running it muted. */
  function replay(from, to, dir) {
    if (depth || !from.length) return false;        // never replay inside a gesture
    const cmd = from.pop();
    muted++;
    try { cmd[dir](); }
    catch (err) { console.error('[history]', err); toast(dir + ' failed'); }
    finally { muted--; }
    to.push(cmd);
    if (typeof pruneSelection === 'function') pruneSelection();
    wiresDirty = true; updPlugs(); showInsp(); emit();
    return true;
  }
  return {
    /** true when edits are being recorded (cheap guard before building snapshots) */
    get active() { return muted === 0; },
    get canUndo() { return undoS.length > 0; },
    get canRedo() { return redoS.length > 0; },
    get undoLabel() { return undoS.length ? undoS[undoS.length - 1].label : ''; },
    get redoLabel() { return redoS.length ? redoS[redoS.length - 1].label : ''; },
    onChange(fn) { subs.push(fn); },
    record(cmd) { if (muted) return; group ? group.push(cmd) : push(cmd); },
    begin(label) { if (depth++ === 0) { group = []; gLabel = label; } },
    end() {
      if (--depth > 0) return;
      depth = 0;
      const g = group; group = null;
      if (!g || !g.length) return;
      if (g.length === 1) return push(g[0]);
      push({                                        // composite: reverse on undo
        label: gLabel,
        undo() { for (let i = g.length - 1; i >= 0; i--) g[i].undo(); },
        redo() { g.forEach(c => c.redo()); }
      });
    },
    run(label, fn) { this.begin(label); try { return fn(); } finally { this.end(); } },
    mute(fn) { muted++; try { return fn(); } finally { muted--; } },
    undo() { return replay(undoS, redoS, 'undo'); },
    redo() { return replay(redoS, undoS, 'redo'); },
    clear() { undoS.length = redoS.length = 0; emit(); },
    /**
     * Run a whole-rack change (load patch, clear) as ONE undo step by storing
     * before/after patch snapshots. Undo rebuilds the rack with the same ids.
     */
    replace(label, fn) {
      if (muted) return fn();
      const before = serialize();
      let out;
      try { this.mute(() => { out = fn(); }); }
      catch (err) {                                 // roll back: never lose the user's rack
        this.mute(() => { try { loadPatchData(before); } catch (e2) { console.error('[history] rollback failed', e2); } });
        throw err;
      }
      const after = serialize();
      this.record({
        label,
        undo() { loadPatchData(before); },
        redo() { loadPatchData(after); }
      });
      return out;
    }
  };
})();
/* ---------------------------------------------------------------------------
 * Command factories. Each is called AFTER the action has been applied.
 * ------------------------------------------------------------------------- */
/** A module was created. Snapshot lazily (at undo time) so later edits survive redo. */
function recAddModule(m) {
  if (!history.active) return;
  const id = m.id;
  let snap = null;
  history.record({
    label: 'add ' + m.def.name,
    undo() { const cur = modById(id); if (!cur) return; snap = exportModule(cur); removeModule(cur); },
    redo() { if (snap) importFragment({ v: SCHEMA, mods: [snap], cs: [] }, { keepIds: true }); }
  });
}
/** A module is about to be torn down (its cables are already gone). */
function recRemoveModule(m) {
  if (!history.active) return;
  const id = m.id, snap = exportModule(m);
  history.record({
    label: 'delete ' + m.def.name,
    undo() { importFragment({ v: SCHEMA, mods: [snap], cs: [] }, { keepIds: true }); },
    redo() { const cur = modById(id); if (cur) removeModule(cur); }
  });
}
/** A cable was added (added=true) or is about to be removed (added=false). */
function recCable(c, added) {
  if (!history.active) return;
  const ref = cableRef(c);
  const add = () => connectRef(ref);
  const del = () => { const x = findConnByRef(ref); if (x) disconnect(x); };
  history.record({ label: added ? 'patch cable' : 'unplug cable',
                   undo: added ? del : add, redo: added ? add : del });
}
/** A cable's depth changed from `before` to its current value. */
function recAmount(c, before, merge = true) {
  if (!history.active || c.amount === before) return;
  const ref = cableRef(c);
  const apply = v => { const x = findConnByRef(ref); if (x) setAmount(x, v); };
  history.record({
    label: 'cable depth', key: merge ? 'amt:' + refKey(ref) : undefined,
    before, after: c.amount,
    merge(n) { this.after = n.after; },
    undo() { apply(this.before); }, redo() { apply(this.after); }
  });
}
/** Change a cable depth AND record it (used by sliders, buttons, alt-drag). */
function editDepth(c, value, { merge = true } = {}) {
  const before = c.amount;
  if (before === value) return;
  setAmount(c, value);
  recAmount(c, before, merge);
}
/** A parameter's base value changed from `before` to its current value. */
function recParam(p, before, { merge = true } = {}) {
  if (!history.active || p.value === before) return;
  const mid = p.m.id, pid = p.id;
  const apply = v => { const m = modById(mid); if (m && m.params[pid]) m.params[pid].setValue(v); };
  history.record({
    label: 'edit ' + p.label, key: merge ? 'p:' + mid + '.' + pid : undefined,
    before, after: p.value,
    merge(n) { this.after = n.after; },
    undo() { apply(this.before); }, redo() { apply(this.after); }
  });
}
/** Move one or more modules. entries: [{id, from:{x,y}, to:{x,y}}] */
function recMove(entries) {
  if (!history.active || !entries.length) return;
  const go = key => entries.forEach(e => { const m = modById(e.id); if (m) placeModule(m, e[key].x, e[key].y); });
  history.record({ label: entries.length > 1 ? 'move ' + entries.length + ' modules' : 'move module',
                   undo: () => go('from'), redo: () => go('to') });
}
/** Absolute module placement (the single place that writes m.x / m.y). */
function placeModule(m, x, y) {
  m.x = x; m.y = y;
  m.el.style.left = x + 'px';
  m.el.style.top  = y + 'px';
  wiresDirty = true;
}
/** Collapse / expand toggled. */
function recCollapse(m, wasCollapsed) {
  if (!history.active) return;
  const id = m.id;
  const set = v => { const x = modById(id); if (x) x.setCollapsed(v); };
  history.record({ label: 'collapse', undo: () => set(wasCollapsed), redo: () => set(!wasCollapsed) });
}
/* ---- module-private state (e.g. sequencer steps) ---- */
const snapshotState = m => {
  const f = m.def.snap || m.def.save;               // def.snap = undo-relevant subset
  return f ? JSON.parse(JSON.stringify(f(m))) : null;
};
/**
 * Capture a module's state now; call .commit(label) when the gesture ends and
 * a history step is recorded only if something actually changed.
 *   const ed = stateEditor(m);  …mutate m.state…  ed.commit('edit steps');
 */
function stateEditor(m) {
  const id = m.id, before = snapshotState(m);
  return {
    commit(label = 'edit ' + m.def.name) {
      if (!history.active) return;
      const after = snapshotState(m);
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const apply = s => { const x = modById(id); if (x && x.def.load) x.def.load(x, s); };
      history.record({ label, undo: () => apply(before), redo: () => apply(after) });
    }
  };
}
/** User-initiated tempo change (coalesces drags). */
function userTempo(v) {
  const before = transport.bpm;
  transport.setTempo(v);
  if (!history.active || before === transport.bpm) return;
  history.record({
    label: 'tempo', key: 'bpm', before, after: transport.bpm,
    merge(n) { this.after = n.after; },
    undo() { transport.setTempo(this.before); }, redo() { transport.setTempo(this.after); }
  });
}
/* ---- toolbar buttons reflect history state ---- */
history.onChange(() => {
  const u = $('#undo'), r = $('#redo');
  if (!u) return;
  u.disabled = !history.canUndo;
  r.disabled = !history.canRedo;
  u.title = 'Undo' + (history.undoLabel ? ': ' + history.undoLabel : '') + ' (Ctrl+Z)';
  r.title = 'Redo' + (history.redoLabel ? ': ' + history.redoLabel : '') + ' (Ctrl+Shift+Z)';
});
