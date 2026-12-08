/* =============================================================================
 * 6 · MODULE FACTORY
 * -----------------------------------------------------------------------------
 * addModule() builds the frame, header and layout containers, then hands the
 * module object to DEFS[type].build(m).
 *
 * THE MODULE OBJECT (what build() receives)
 *   m.id/type/def        identity
 *   m.x, m.y, m.w, m.hh  position and measured size (scene coordinates)
 *   m.el/.body/.head     DOM
 *   m.inCol/.center/.outCol   layout columns of the I/O row
 *   m.ctrls              container for knob rows / selects
 *   m.params / m.plist   parameters by id / in order
 *   m.ins / m.outs       jack objects
 *   m.state              free-form, persisted via def.save()/def.load()
 *
 * HELPERS AVAILABLE ON m
 *   m.param(def)         create a single parameter widget (returns the element)
 *   m.knobs([defs], host) create a row of knobs
 *   m.addIn(def) / m.addOut(def)  create a jack
 *   m.viz(height)        create a canvas in the centre column, returns its 2D ctx
 *                        (ctx.canvas.W / .H are the CSS pixel dimensions)
 *   m.label(text)        small caption/divider inside m.ctrls
 *   m.node(audioNode)    register a node so it is stopped+disconnected on delete
 *
 * OPTIONAL HOOKS A MODULE MAY SET
 *   m.draw(timestamp)        per animation frame, only when on-screen
 *   m.sched(now, ahead)      every ~22 ms, for look-ahead event scheduling
 *   m.locate(beat, time)     transport play/seek/loop: phase-lock to `beat` at `time`
 *   m.reset(time)            legacy fallback when there is no m.locate
 *   m.setT()                 called when the BPM changes (tempo-synced modules)
 *   m.free()                 per-instance teardown (called by removeModule)
 *   m.trigNow(t, vel, dur)   convenience manual trigger
 *
 * OPTIONAL HOOKS ON THE DEF
 *   def.save(m) -> object    extra state for presets (e.g. sequencer steps)
 *   def.load(m, obj)         restore that state
 *   def.free(m)              per-TYPE teardown (never assign it from build(): use m.free)
 * ==========================================================================*/


 function addModule(type, x, y, id) {
  const def = DEFS[type];
  if (!def) return null;
  modCount[type] = (modCount[type] || 0) + 1;
  const m = {
    id: id || ('m' + (idc++)),
    type, def,
    ctx: RACK_ENGINE,
    x: Math.round(x) || 0, y: Math.round(y) || 0,
    params: {}, plist: [],
    ins: [], outs: [],
    nodes: [],
    state: {},
    w: def.w, hh: 120
  };
  // keep the id counter ahead of any explicit id
  if (id) { const n = +id.slice(1); if (n >= idc) idc = n + 1; }
  /* ---- frame ---- */
  const el = h('div', 'mod');
  el.style.cssText = `left:${m.x}px;top:${m.y}px;width:${def.w}px;--mc:${def.color}`;
  el.dataset.name = def.name + ' ' + modCount[type];            // read by the zoomed-out (LOD) label, see CSS
  el.dataset.glyph = def.glyph;
  el.innerHTML = `
    <div class="mhead">
      <span class="dot"></span>
      <span class="ttl">${def.name} ${modCount[type]}</span>
      <button class="mb" data-a="rnd" title="randomise">🎲</button>
      <button class="mb" data-a="dup" title="duplicate (Shift = with cables)">⧉</button>
      <button class="mb" data-a="col" title="collapse">▾</button>
      <button class="mb" data-a="del" title="delete">✕</button>
    </div>
    <div class="mbody"></div>`;
  m.el   = el;
  m.body = el.querySelector('.mbody');
  m.head = el.querySelector('.mhead');
  /* ---- layout: [inputs] [visualiser] [outputs] then the control area ---- */
  m.ioRow  = h('div', 'iorow');
  m.inCol  = h('div', 'iocol in');
  m.center = h('div', 'iocenter');
  m.outCol = h('div', 'iocol out');
  m.ioRow.append(m.inCol, m.center, m.outCol);
  m.body.append(m.ioRow);
  m.ctrls = h('div', 'ctrls');
  m.body.append(m.ctrls);
  /* ---- builder helpers (unchanged) ---- */
  m.param = d => {
    const p = new P(m, d);
    m.params[d.id] = p;
    m.plist.push(p);
    const e = d.k === 'knob'   ? knobEl(p)
            : d.k === 'select' ? selEl(p)
            : tgEl(p);
    p.apply();
    p.render();
    return e;
  };
  m.knobs = (arr, host) => {
    const r = h('div', 'row');
    arr.forEach(d => r.appendChild(m.param(d)));
    (host || m.ctrls).appendChild(r);
    return r;
  };
  m.addIn = d => {
    const j = { ...d, dir: 'in', m, conns: [] };
    j.el = jackEl(j); m.inCol.appendChild(j.el); m.ins.push(j);
    return j;
  };
  m.addOut = d => {
    const j = { ...d, dir: 'out', m, conns: [], cv: 0 };
    j.el = jackEl(j); m.outCol.appendChild(j.el); m.outs.push(j);
    return j;
  };
  m.viz = hgt => {
    const c = h('canvas', 'viz');
    const w = def.w - 16;
    c.width  = w * devicePixelRatio;
    c.height = hgt * devicePixelRatio;
    c.style.height = hgt + 'px';
    const ctx = c.getContext('2d');
    ctx.scale(devicePixelRatio, devicePixelRatio);
    c.W = w; c.H = hgt;
    m.center.appendChild(c);
    (m.vizList = m.vizList || []).push(ctx);      // re-scaled when devicePixelRatio changes
    return ctx;
  };
  m.label = t => { m.ctrls.appendChild(h('div', 'minilbl', t)); };
  m.node  = n => { m.nodes.push(n); return n; };
  /** Collapse / expand without touching history (callers record if needed). */
  m.setCollapsed = flag => {
    el.classList.toggle('col', !!flag);
    el.querySelector('[data-a=col]').textContent = flag ? '▸' : '▾';
    setTimeout(() => { measure(m); wiresDirty = true; }, 20);
  };
  /* ---- let the module build itself, then show it ----
     A failing build must never leave half a module behind (or abort a load). */
  try { def.build(m); }
  catch (err) {
    console.error('[addModule] ' + type + ' failed to build', err);
    m.nodes.forEach(n => { try { n.stop && n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });
    modCount[type]--;
    return null;
  }
  RACK_HOST.appendChild(el);
  /* ---- header: click selects (Shift/Ctrl toggles), drag moves the whole selection ---- */
  m.head.addEventListener('pointerdown', e => {
    if (e.target.closest('.mb')) return;            // header buttons handled below
    e.stopPropagation();
    const additive = e.shiftKey || e.ctrlKey || e.metaKey || viewUI.selectMode;
    if (additive) {
      select(m, 'toggle');
      if (!selSet.has(m)) return;                   // toggled OFF: don't start a drag
    } else if (!selSet.has(m)) {
      select(m);                                    // unselected module: becomes the selection
    } else {
      selMod = m; showInsp();                       // member of a group: keep the group
    }
    beginModuleDrag(e, m, additive);
  });
  /* ---- header buttons ---- */
  m.head.addEventListener('click', e => {
    const b = e.target.closest('.mb');
    if (!b) return;
    switch (b.dataset.a) {
      case 'del': {                                  // delete me, or the whole selection
        const list = selSet.has(m) ? selectedMods() : [m];
        removeModules(list);
        if (UIM.touch) { NATIVE.haptic('medium'); toast('deleted ' + (list.length > 1 ? list.length + ' modules' : m.el.dataset.name) + ' — tap ↶ to undo'); }
        break;
      }
      case 'col': {
        const was = el.classList.contains('col');
        m.setCollapsed(!was);
        recCollapse(m, was);
        break;
      }
      case 'dup': {                                  // Shift = also clone cables
        duplicateModules(selSet.has(m) ? selectedMods() : [m],
                         { cables: e.shiftKey ? 'both' : null });
        break;
      }
      case 'rnd':                                    // randomise (skips nornd params)
        history.run('randomise ' + def.name, () => m.plist.forEach(p => {
          if (p.nornd) return;
          const before = p.value;
          if (p.k === 'knob')        p.setValue(p.rnd ? lerp(p.rnd[0], p.rnd[1], Math.random())   // safe range
                                                  : n2p(p, Math.random()));
          else if (p.k === 'select') p.setValue(p.opts[(Math.random() * p.opts.length) | 0]);
          recParam(p, before, { merge: false });
        }));
        break;
    }
  });
  modules.push(m);
  syncToTransport(m);                                // phase-lock if the transport is running
  recAddModule(m);
  requestAnimationFrame(() => { measure(m); wiresDirty = true; });
  return m;
}
/** Cache the module's rendered size (used for culling, fit-view and marquee). */
function measure(m) { m.w = m.el.offsetWidth; m.hh = m.el.offsetHeight; fitCanvases(m); }
/**
 * m.viz() can only guess a canvas's width before the module is laid out (the jack
 * columns take part of the row). Once it is in the DOM, size each backing store to
 * the real CSS width so drawings are neither squashed nor blurry.
 */
function fitCanvases(m) {
  const r = devicePixelRatio;
  let changed = false;
  for (const ctx of (m.vizList || [])) {
    const c = ctx.canvas, cw = c.clientWidth;
    if (!cw || Math.abs(cw - c.W) < .5) continue;
    c.W = cw; c.width = Math.round(cw * r); c.height = Math.round(c.H * r);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    changed = true;
  }
  if (changed && m.onDpr) { try { m.onDpr(r); } catch (e) {} }
}
/**
 * Fully remove a module: cables, taps, audio nodes, DOM.
 * Cables are disconnected FIRST (each recording itself), then the module is
 * snapshotted, so undo restores module-then-cables in the right order.
 */
function removeModule(m) {
  history.begin('delete ' + m.def.name);
  try {
    [...conns].forEach(c => { if (c.from.m === m || c.to.m === m) disconnect(c); });
    recRemoveModule(m);
    m.plist.forEach(p => liveParams.delete(p));
    m.outs.forEach(j => tapped.delete(j));
    if (m.free)     { try { m.free(); }      catch (e) {} }   // per-instance teardown (LFO osc, KEYS notes)
    if (m.def.free) { try { m.def.free(m); } catch (e) {} }   // per-type teardown
    m.nodes.forEach(n => {
      try { n.stop && n.stop(); } catch (e) {}
      try { n.disconnect(); }    catch (e) {}
    });
    m.el.remove();
    modules.splice(modules.indexOf(m), 1);
    selSet.delete(m);
    if (selMod === m) { selMod = [...selSet].pop() || null; }
    showInsp();
  } finally { history.end(); }
}
/** Remove several modules as ONE undo step. */
function removeModules(list) {
  if (!list.length) return;
  history.run(list.length > 1 ? 'delete ' + list.length + ' modules' : 'delete ' + list[0].def.name,
              () => [...list].forEach(removeModule));
}




/* =============================================================================
 * 7 · JACKS, CABLES & ROUTING
 * -----------------------------------------------------------------------------
 * JACK OBJECT
 *   { id, label, kind:'sig'|'trig', dir:'in'|'out', m, el, conns[],
 *     node:   AudioNode            (sig jacks)
 *     onTrig: (t, vel, dur) => {}  (trig inputs)
 *     cv:     number               (out jacks: live value, filled by the tap) }
 *
 * CONNECTION OBJECT
 *   { id, kind, amount,
 *     from: {m, j},                       always an output jack
 *     to:   {m, j} | {m, p}               input jack OR parameter
 *     g:    GainNode                      the attenuverter (sig connections only)
 *     g2:   SVGGElement, paths[]          the cable graphics }
 * ==========================================================================*/

/**
 * Attach a tiny analyser to an output jack so JavaScript can read its current
 * value once per frame (needed for knob mod rings and control-rate parameters).
 */
function mkTap(j) {
  if (j.tap || !j.node) return;
  try {
    const a = j.m.ctx.ac.createAnalyser();
    a.fftSize = 32;                       // smallest allowed; we just want a value
    a.smoothingTimeConstant = 0;
    j.node.connect(a);
    j.tap = a;
    j.buf = new Float32Array(32);
    tapped.add(j);
  } catch (e) { /* jack has no node (e.g. gate outs) */ }
}

/** Type compatibility check: triggers to triggers, signals to signals/params. */
function canConnect(from, to) {
  if (!from || !to) return false;
  if (from.dir !== 'out') return false;
  const toKind = to.param ? 'param' : to.kind;
  if (from.kind === 'trig') return toKind === 'trig';
  return toKind === 'sig' || toKind === 'param';
}

/**
 * Create a connection.
 * @param {object} from   output jack
 * @param {object} to     input jack, or {m, param} for modulation
 * @param {number} [amount] depth, default 1 for audio / 0.5 for modulation
 */
function connect(from, to, amount) {
  if (!canConnect(from, to)) return null;

  // refuse exact duplicates
  const dup = conns.find(c => c.from.j === from &&
    ((to.param && c.to.p === to.param) || (!to.param && c.to.j === to)));
  if (dup) return dup;

  const c = {
    id: 'c' + (idc++),
    kind: from.kind,
    amount: amount == null ? (to.param ? 0.5 : 1) : amount,
    from: { m: from.m, j: from },
    to:   to.param ? { m: to.m, p: to.param } : { m: to.m, j: to }
  };

  // audio/CV connections get their own gain node = the cable's depth control
  if (from.kind === 'sig') {
    const ac = from.m.ctx.ac;
    c.g = ac.createGain();
    /* Feedback guard: the Web Audio spec mutes any cycle without a DelayNode
       (Firefox/Safari do; Chromium happens not to). If this cable closes an audio
       loop, route it through a minimal delay (clamped by the engine to one 128-frame
       render quantum, ≈ 3 ms) so feedback patches sound the same everywhere. */
    const audible = !c.to.p || (c.to.p.mod && c.to.p.mod.targets && c.to.p.mod.targets.length);
    if (audible && (c.to.m === from.m || audioPathExists(c.to.m, from.m))) {
      c.dly = ac.createDelay(0.05);
      c.dly.delayTime.value = 128 / ac.sampleRate;
      try { from.node.connect(c.dly); c.dly.connect(c.g); } catch (e) {}
      if (history.active && !HEADLESS) toast('feedback loop · ' + (128 / ac.sampleRate * 1000).toFixed(1) + ' ms delay inserted');
    } else {
      try { from.node.connect(c.g); } catch (e) {}
    }
    if (c.to.p) {
      ((c.to.p.mod && c.to.p.mod.targets) || []).forEach(t => {
        try { c.g.connect(t); } catch (e) {}
      });
    } else {
      try { c.g.connect(c.to.j.node); } catch (e) {}
    }
  }
  // trigger connections carry no audio — fireTrig() walks jack.conns instead

  from.conns.push(c);
  (c.to.p ? c.to.p.conns : c.to.j.conns).push(c);
  conns.push(c);

  drawWire(c);
  setAmount(c, c.amount);
  if (c.to.p) c.to.p.refreshMod();
  updPlugs();
  recCable(c, true);
  return c;
}

/**
 * Is there an audio path from module `a` to module `b` through existing cables?
 * Counts signal cables into jacks and into audio-rate parameters (AudioParam
 * connections are part of the graph too). Modules are assumed to pass any input
 * to their outputs — conservative: at worst a harmless 3 ms delay is inserted.
 */
function audioPathExists(a, b) {
  const seen = new Set([a]), stack = [a];
  while (stack.length) {
    const m = stack.pop();
    if (m === b) return true;
    for (const c of conns) {
      if (c.from.m !== m || !c.g || seen.has(c.to.m)) continue;
      if (c.to.p && !(c.to.p.mod && c.to.p.mod.targets && c.to.p.mod.targets.length)) continue;
      seen.add(c.to.m); stack.push(c.to.m);
    }
  }
  return false;
}

/** Change a cable's depth. For parameters the depth is scaled into param units. */
function setAmount(c, a) {
  c.amount = a;
  if (c.g) {
    let scale = 1;
    if (c.to.p) {
      const md = c.to.p.mod || {};
      scale = md.scale != null ? md.scale : (c.to.p.max - c.to.p.min) / 2;
    }
    c.g.gain.setTargetAtTime(a * scale, c.from.m.ctx.now(), 0.01);
  }
  if (c.to.p) {
    c.to.p.render();
    if (!c.to.p.audioMod) c.to.p.apply();
  }
  if (selConn === c) showInsp();
}

/** Remove a connection and its graphics. */
function disconnect(c) {
  recCable(c, false);            // record before teardown so the ref is still valid
  if (c.g) {
    if (c.dly) {
      try { c.from.j.node.disconnect(c.dly); } catch (e) {}
      try { c.dly.disconnect(); }             catch (e) {}
    } else {
      try { c.from.j.node.disconnect(c.g); } catch (e) {}
    }
    try { c.g.disconnect(); }             catch (e) {}
  }
  const a = c.from.j.conns.indexOf(c);
  if (a >= 0) c.from.j.conns.splice(a, 1);

  const list = c.to.p ? c.to.p.conns : c.to.j.conns;
  const b = list.indexOf(c);
  if (b >= 0) list.splice(b, 1);

  conns.splice(conns.indexOf(c), 1);
  if (c.g2) c.g2.remove();

  if (c.to.p) c.to.p.refreshMod();
  if (selConn === c) { selConn = null; showInsp(); }
  updPlugs();
}

/**
 * Re-point a parameter's audio-rate modulation targets at runtime, moving any
 * existing cables with it. Used by the LFO, which rebuilds its oscillator node
 * whenever the waveform changes.
 */
function rewireParam(p, targets) {
  const old = (p.mod && p.mod.targets) || [];
  p.conns.forEach(c => {
    if (!c.g) return;
    old.forEach(t => { try { c.g.disconnect(t); } catch (e) {} });
  });

  p.mod.targets = targets;
  p.audioMod = !!targets.length;

  p.conns.forEach(c => {
    if (!c.g) return;
    targets.forEach(t => { try { c.g.connect(t); } catch (e) {} });
    setAmount(c, c.amount);
  });

  p.refreshMod();
  p.apply();
}

/** Light up the plugs that currently have something patched into them. */
function updPlugs() {
  modules.forEach(m => {
    [...m.ins, ...m.outs].forEach(j => {
      j.el.querySelector('.plug').classList.toggle('conn', j.conns.length > 0);
    });
  });
}


/* ------------------------------------------------------------- jack DOM + cables */

/**
 * Build a jack element.
 *   left-drag  = start / re-route a cable
 *   right-click = unplug everything on this jack
 */
function jackEl(j) {
  const e = h('div', 'jack', `<i class="plug"></i><span class="jl">${j.label}</span>`);
  e.dataset.jack = j.id;
  e.dataset.mod  = j.m.id;
  e.dataset.kind = j.kind;
  e.dataset.dir  = j.dir;

  e.addEventListener('pointerdown', ev => {
    ev.stopPropagation();
    if (ev.button === 2) {
      history.run('unplug jack', () => [...j.conns].forEach(disconnect));
      return;
    }
    if (ev.button !== 0) return;
    startCable(ev, j);
  });

  return e;
}

let wiresDirty = true;    // set whenever something moved; the rAF loop relays out
let tmpPath    = null;    // the rubber-band cable while dragging

/** Scene-space centre of a jack (or of a knob, for modulation cables). */
function jackPos(o) {
  const m  = o.m;
  const el = o.el || o.p.el;

  // collapsed module: anchor on the module edge instead
  if (!el || !el.offsetParent) {
    return { x: m.x + (o.dir === 'out' ? m.w : 0), y: m.y + 14 };
  }
  const r = el.getBoundingClientRect();
  const s = stage.getBoundingClientRect();
  return { x: (r.left + r.width  / 2 - s.left - view.x) / view.z,
           y: (r.top  + r.height / 2 - s.top  - view.y) / view.z };
}

/** Cubic bezier with a little gravity sag, from point a to point b. */
function wpath(a, b) {
  const dx  = Math.max(44, Math.min(200, Math.abs(b.x - a.x) * 0.55));
  const sag = Math.min(46, Math.abs(b.x - a.x) * 0.12 + 14);
  return `M${a.x} ${a.y} C${a.x + dx} ${a.y + sag * .5},${b.x - dx} ${b.y + sag * .5},${b.x} ${b.y}`;
}

/** Create the SVG for a cable (hit area + glow + animated dashes). */
function drawWire(c) {
  if (HEADLESS) { c.paths = []; return; }     // offline copy: no SVG
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('class', 'wire' + (c.kind === 'trig' ? ' trig' : ''));
  const col = c.from.m.def.color;
  g.innerHTML =
    `<path class="wire-hit"/>
     <path class="wire-bg" stroke="${col}"/>
     <path class="wire-fg" stroke="${col}"/>`;
  wlayer.appendChild(g);

  c.g2    = g;
  c.paths = [...g.querySelectorAll('path')];

  g.querySelector('.wire-hit').addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (e.button === 2) { disconnect(c); toast('unplugged'); return; }   // right-click cuts
    selectConn(c);
  });

  wiresDirty = true;
}

/* -----------------------------------------------------------------------------
 * 6.5 · SELECTION
 * --------------------------------------------------------------------------- */
 const selSet = new Set();                          // every selected module
/** Selected modules in stable (creation) order. */
const selectedMods = () => modules.filter(m => selSet.has(m));
/** Apply the selection state to the DOM and the inspector. */
function syncSelection() {
  modules.forEach(x => x.el.classList.toggle('sel', selSet.has(x)));
  showInsp();
}
/**
 * Select a module.
 * @param {object|null} m     module, or null to clear
 * @param {'set'|'add'|'toggle'} [mode='set']
 */
function select(m, mode = 'set') {
  if (selConn) { selConn.g2.classList.remove('sel'); selConn = null; }
  if (!m) { selSet.clear(); selMod = null; }
  else if (mode === 'set')  { selSet.clear(); selSet.add(m); selMod = m; }
  else if (mode === 'add')  { selSet.add(m); selMod = m; }
  else if (mode === 'toggle') {
    if (selSet.has(m)) { selSet.delete(m); if (selMod === m) selMod = [...selSet].pop() || null; }
    else { selSet.add(m); selMod = m; }
  }
  syncSelection();
}
/** Replace (default) or extend the selection with a list of modules. */
function selectMany(list, mode = 'set') {
  if (selConn) { selConn.g2.classList.remove('sel'); selConn = null; }
  if (mode === 'set') selSet.clear();
  list.forEach(m => selSet.add(m));
  selMod = list.length ? list[list.length - 1] : (selSet.size ? [...selSet].pop() : null);
  syncSelection();
}
/** Drop selection entries whose module no longer exists (after undo/redo). */
function pruneSelection() {
  for (const m of [...selSet]) if (!modules.includes(m)) selSet.delete(m);
  if (selMod && !modules.includes(selMod)) selMod = [...selSet].pop() || null;
  syncSelection();
}
/**
 * Drag the current selection by its header. Records ONE history step.
 * A tiny dead-zone prevents accidental moves; a plain click on a member of a
 * multi-selection collapses the selection to that module on release.
 */
function beginModuleDrag(e, anchor, additive) {
  const group = selectedMods();
  const start = group.map(g => ({ id: g.id, m: g, x: g.x, y: g.y }));
  const mx = e.clientX, my = e.clientY, w0 = s2w(mx, my);
  const touch = e.pointerType !== 'mouse';
  let moved = false, lastEv = e, raf = 0;
  anchor.head.setPointerCapture(e.pointerId);
  /* the offset is measured in WORLD space, so it stays right while the canvas auto-scrolls under the finger */
  const place = ev => {
    const w = s2w(ev.clientX, ev.clientY), dx = w.x - w0.x, dy = w.y - w0.y;
    start.forEach(s => placeModule(s.m, s.x + dx, s.y + dy));
  };
  /* touch: hold a module near the edge of the stage and the canvas scrolls (so it can be carried far) */
  const tick = () => {
    const r = stage.getBoundingClientRect(), M = 44, x = lastEv.clientX, y = lastEv.clientY;
    let vx = 0, vy = 0;
    if (x < r.left + M) vx = (r.left + M - x) / M; else if (x > r.right - M) vx = -(x - (r.right - M)) / M;
    if (y < r.top + M) vy = (r.top + M - y) / M; else if (y > r.bottom - M) vy = -(y - (r.bottom - M)) / M;
    if (moved && (vx || vy)) { view.x += vx * 10; view.y += vy * 10; applyView(); place(lastEv); }
    raf = requestAnimationFrame(tick);
  };
  if (touch) raf = requestAnimationFrame(tick);
  const mv = ev => {
    lastEv = ev;
    if (!moved && Math.hypot(ev.clientX - mx, ev.clientY - my) < 3) return;
    moved = true;
    place(ev);
  };
  const up = () => {
    cancelAnimationFrame(raf);
    anchor.head.removeEventListener('pointermove', mv);
    anchor.head.removeEventListener('pointerup', up);
    anchor.head.removeEventListener('pointercancel', up);
    if (moved) {
      recMove(start.map(s => ({ id: s.id, from: { x: s.x, y: s.y }, to: { x: s.m.x, y: s.m.y } })));
    } else if (!additive && group.length > 1) {
      select(anchor);
    }
  };
  anchor.head.addEventListener('pointermove', mv);
  anchor.head.addEventListener('pointerup', up);
  anchor.head.addEventListener('pointercancel', up);
}
/** Bounding box of a module list, in scene units. */
function boundsOf(mods) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  mods.forEach(m => {
    x0 = Math.min(x0, m.x);       y0 = Math.min(y0, m.y);
    x1 = Math.max(x1, m.x + m.w); y1 = Math.max(y1, m.y + m.hh);
  });
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/* --- selectConn (Section 7): REPLACE the original --- */
function selectConn(c) {
  selSet.clear();
  modules.forEach(x => x.el.classList.remove('sel'));
  selMod = null;
  if (selConn) selConn.g2.classList.remove('sel');
  selConn = c;
  c.g2.classList.add('sel');
  showInsp();
}
/** Recompute every cable path (called from the rAF loop when wiresDirty). */
function layoutWires() {
  for (const c of conns) {
    const a = jackPos(c.from.j);
    const b = jackPos(c.to.p ? { m: c.to.m, p: c.to.p } : c.to.j);
    const d = wpath(a, b);
    c.paths.forEach(p => p.setAttribute('d', d));
  }
  wiresDirty = false;
}

/* ----------------------------------------------------------------------------
 * PATCHING BY HAND
 *   • DRAG   output → input jack / knob.  Dragging FROM a connected input picks that
 *            cable up (re-route or drop on nothing to unplug), like a real patch lead.
 *            On touch the cable end floats above the fingertip, snaps to the nearest
 *            valid target within reach, and the canvas scrolls near the screen edge.
 *   • TAP    output, then tap an input jack or knob (pan / zoom freely in between).
 *            Tap a connected input jack to list / unplug its cables.
 * A press only becomes a drag after a small dead-zone, so a tap never unplugs anything.
 * -------------------------------------------------------------------------- */
const TOUCH_REACH = 34;        // px: how far from the cable tip a target may be and still snap
const TOUCH_LIFT  = 30;        // px: the cable tip is drawn this far ABOVE a fingertip

/** Every destination a cable from `src` may end on: [{el, jack|param, m}] (visible ones only). */
function cableTargets(src) {
  const out = [], sr = stage.getBoundingClientRect();
  for (const m of modules) {
    if (m.el.classList.contains('col')) continue;
    for (const j of m.ins) if (canConnect(src, j)) out.push({ el: j.el, jack: j, m });
    if (src.kind === 'sig') for (const p of m.plist) if (p.k === 'knob' && p.mod && p.el) out.push({ el: p.el, param: p, m });
  }
  return out.filter(t => {
    const r = t.el.getBoundingClientRect();
    if (!r.width || r.right < sr.left || r.left > sr.right || r.bottom < sr.top || r.top > sr.bottom) return false;
    t.cx = r.left + r.width / 2; t.cy = r.top + (t.param ? r.width * 0.45 : r.height / 2);
    return true;
  });
}
/** Target under / nearest to a client point. `reach` = snap radius in px (0 = exact hit only). */
function cableTargetAt(src, x, y, list, reach) {
  const el = document.elementFromPoint(x, y);
  const jk = el && el.closest('[data-jack]'), kn = el && el.closest('.kn');
  if (jk) {
    const m = modules.find(q => q.id === jk.dataset.mod);
    const t = m && m.ins.find(q => q.id === jk.dataset.jack);
    if (t && canConnect(src, t)) return { el: jk, jack: t, m };
  } else if (kn && src.kind === 'sig') {
    const m = modules.find(q => q.id === kn.dataset.mod), p = m && m.params[kn.dataset.param];
    if (p && p.mod) return { el: kn, param: p, m };
  }
  if (!reach) return null;
  let best = null, bd = reach;
  for (const t of list) {
    const d = Math.hypot(t.cx - x, t.cy - y);
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

/** Tap-to-patch state: the output jack waiting for a destination. */
const patchArm = (() => {
  let src = null;
  const hint = () => $('#patchhint');
  const active = () => !!src;
  function cancel(silent) {
    if (!src) return;
    src.el.classList.remove('armed');
    document.body.classList.remove('drag-sig', 'drag-trig');
    hint().classList.add('hide');
    src = null;
  }
  function arm(j) {
    cancel();
    src = j;
    j.el.classList.add('armed');
    document.body.classList.add(j.kind === 'trig' ? 'drag-trig' : 'drag-sig');
    $('#phtxt').textContent = j.m.el.querySelector('.ttl').textContent + ' · ' + j.label + ' → tap an input' + (j.kind === 'sig' ? ' or knob' : '');
    hint().classList.remove('hide');
    NATIVE.haptic('light');
  }
  /** target: input jack object, or {m, param}. Returns the new cable. */
  function finish(target) {
    if (!src) return null;
    const from = src;
    cancel();
    if (!canConnect(from, target)) { toast(from.kind === 'trig' ? 'triggers only go to trigger inputs' : 'that can\'t be patched here'); return null; }
    let c = null;
    history.run('patch cable', () => { c = connect(from, target); });
    if (c) { selectConn(c); NATIVE.haptic('success'); }
    return c;
  }
  $('#phx').onclick = () => cancel();
  return { active, arm, cancel, finish, get src() { return src; } };
})();

function startCable(e, j) {
  /* second tap of tap-to-patch: this input is the destination */
  if (patchArm.active() && j.dir === 'in') { patchArm.finish(j); return; }
  if (j.dir === 'in' && !j.conns.length) {             // empty input, nothing armed → just a hint on tap
    const up0 = () => { window.removeEventListener('pointerup', up0); if (e.pointerType !== 'mouse') toast('drag or tap an output first, then this input'); };
    window.addEventListener('pointerup', up0);
    return;
  }
  const touch = e.pointerType !== 'mouse';
  const x0 = e.clientX, y0 = e.clientY, thr = touch ? 10 : 4;
  let started = false, src = j, list = null, snap = null, lastEv = e, raf = 0, ret = null;

  const begin = () => {
    started = true;
    history.begin('patch cable');                      // pick-up + drop = ONE undo step
    if (j.dir === 'in') {                              // pick the existing cable up
      const c = j.conns[j.conns.length - 1];
      src = c.from.j;
      disconnect(c);
    }
    patchArm.cancel();
    document.body.classList.add(src.kind === 'trig' ? 'drag-trig' : 'drag-sig');   // highlight valid targets
    tmpPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tmpPath.setAttribute('class', 'wire-bg');
    tmpPath.setAttribute('stroke', src.m.def.color);
    tmpPath.style.opacity = .8;
    wlayer.appendChild(tmpPath);
    if (touch) {
      ret = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      ret.setAttribute('class', 'reticle'); ret.setAttribute('r', 11 / view.z);
      wlayer.appendChild(ret);
    }
    list = cableTargets(src);
    NATIVE.haptic('light');
    if (touch) raf = requestAnimationFrame(tick);
  };
  const tip = ev => ({ x: ev.clientX, y: ev.clientY - (touch ? TOUCH_LIFT : 0) });
  const update = ev => {
    lastEv = ev;
    const t = tip(ev);
    const hit = cableTargetAt(src, t.x, t.y, list, touch ? TOUCH_REACH : 0);
    if (hit !== snap && !(hit && snap && hit.el === snap.el)) {
      if (snap) snap.el.classList.remove('snap');
      snap = hit;
      if (snap) { snap.el.classList.add('snap'); NATIVE.haptic('select'); }
    }
    /* the cable end sticks to the snapped target, otherwise follows the tip */
    let end = s2w(t.x, t.y);
    if (snap) { const r = snap.el.getBoundingClientRect(); end = s2w(r.left + r.width / 2, r.top + (snap.param ? r.width * 0.45 : r.height / 2)); }
    tmpPath.setAttribute('d', wpath(jackPos(src), end));
    if (ret) { ret.setAttribute('cx', end.x); ret.setAttribute('cy', end.y); ret.setAttribute('r', (snap ? 15 : 10) / view.z); }
  };
  /* edge auto-pan (touch): hold the cable near the edge of the stage to scroll */
  const tick = () => {
    if (!started) return;
    const r = stage.getBoundingClientRect(), t = tip(lastEv), M = 46;
    let vx = 0, vy = 0;
    if (t.x < r.left + M) vx = (r.left + M - t.x) / M; else if (t.x > r.right - M) vx = -(t.x - (r.right - M)) / M;
    if (t.y < r.top + M) vy = (r.top + M - t.y) / M; else if (t.y > r.bottom - M) vy = -(t.y - (r.bottom - M)) / M;
    if (vx || vy) {
      view.x += vx * 11; view.y += vy * 11; applyView();
      list = cableTargets(src);
      update(lastEv);
    }
    raf = requestAnimationFrame(tick);
  };
  const mv = ev => {
    if (!started) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < thr) return;
      begin();
    }
    update(ev);
  };
  const up = ev => {
    window.removeEventListener('pointermove', mv);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    cancelAnimationFrame(raf);
    if (!started) {                                    // a TAP
      if (ev.type !== 'pointerup') return;
      if (j.dir === 'out') patchArm.active() && patchArm.src === j ? patchArm.cancel() : patchArm.arm(j);
      else jackPopover.open(j);
      return;
    }
    tmpPath.remove(); tmpPath = null;
    if (ret) ret.remove();
    if (snap) snap.el.classList.remove('snap');
    document.body.classList.remove('drag-trig', 'drag-sig');
    const t = tip(ev);
    const tgt = ev.type === 'pointerup' ? (snap || cableTargetAt(src, t.x, t.y, list, 0)) : null;
    if (tgt) {
      const c = connect(src, tgt.jack || { m: tgt.m, param: tgt.param });
      if (c) { selectConn(c); NATIVE.haptic('success'); }
    } else {
      const el = ev.type === 'pointerup' ? document.elementFromPoint(t.x, t.y) : null;
      if (el && el.closest('.kn') && src.kind === 'sig') toast('that knob is not modulatable');
      else if (j.dir === 'in') toast('unplugged');
    }
    history.end();
  };
  window.addEventListener('pointermove', mv);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/**
 * Fire a trigger out of an output jack to everything patched to it.
 * Cable depth scales velocity.
 */
/* ===== NOTE PROTOCOL ==========================================================
 * Trigger events:   onTrig(t, vel, dur, note)   +   optional   onRel(t, note)
 *   t     audio time            vel   velocity (cable depth scales it)
 *   dur   seconds, or null = "held until fireRel()"
 *   note  MIDI note number (60 = C4); undefined for note-less sources
 * Sources:   SEQ Gate (timed), KEYS Gate/Notes (held)
 * Receivers: ENV (hold/release), POLY (voice allocation), DRUM (ignores note)
 * ========================================================================== */
 function fireTrig(jack, t, vel, dur, note) {
  for (const c of jack.conns) {
    const to = c.to.j;
    if (!to || !to.onTrig) continue;
    try { to.onTrig(t, vel * c.amount, dur, note); }
    catch (e) { console.error('[trig] ' + to.m.type + '.' + to.id, e); }
  }
}
/** Release a held note (only meaningful for events fired with dur === null). */
function fireRel(jack, t, note) {
  for (const c of jack.conns) {
    const to = c.to.j;
    if (!to || !to.onRel) continue;
    try { to.onRel(t, note); }
    catch (e) { console.error('[rel] ' + to.m.type + '.' + to.id, e); }
  }
}
